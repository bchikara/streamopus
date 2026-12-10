/**
 * The AI quality work against a real local Mongo (trackers clip-score-learns,
 * viral-detect-transcript, ai-diarization):
 * - a workspace with posted clips and their results learns its own weights
 *   (the signals that went with better results weigh more), and the review's
 *   moments carry the calibrated scores, why chips and "based on N clips";
 *   a workspace with too few results keeps the defaults;
 * - a re-run with the newer detector clears the older version's untouched
 *   suggestions but keeps kept, trimmed, drafted or posted ones;
 * - naming a speaker rebuilds the stored full text with the name, and names
 *   the same person in the session's other track-labelled takes, never in a
 *   take labelled by a model or one where the owner chose another name.
 *
 *   run:   npx tsx src/services/__checks__/ai-quality-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI's server, default localhost:27017;
 *          a database of its own, dropped at the end).
 */
import dotenv from 'dotenv';
dotenv.config();
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';
import { rng } from './fixtures/aiQualityTakes';

let passed = 0;
let failed = 0;
async function check(name: string, fn: () => Promise<void>): Promise<void> {
  try { await fn(); passed++; process.stdout.write(`ok   ${name}\n`); } catch (e) { failed++; process.stderr.write(`FAIL ${name}\n${(e as Error).stack}\n`); }
}

const oid = () => new mongoose.Types.ObjectId();
const DAY = 86_400_000;

async function main(): Promise<void> {
  await openCheckDb('ai-quality');
  const { Project, Recording } = await import('../../models/Project');
  const { Workspace } = await import('../../models/Workspace');
  const { Clip } = await import('../../models/Clip');
  const { ClipOutcome } = await import('../../models/PostMetrics');
  const { Transcript } = await import('../../models/Transcript');
  const { PublisherDraft } = await import('../../models/PublisherDraft');
  const { workspaceModel, forgetWorkspaceModel } = await import('../clipScore/workspaceModel');
  const { takeMomentsWithBasis } = await import('../momentScore/takeMoments');
  const { clearSuperseded } = await import('../clipScore/superseded');
  const { DEFAULT_WEIGHTS } = await import('../../utils/clipScoreModel');
  const { nameInOtherTakes, refreshNamedText } = await import('../speakerNamesEverywhere');

  const owner = oid();
  const ws = await Workspace.create({ name: 'AI quality', ownerId: owner, members: [{ userId: owner, role: 'owner' }] });
  const show = await Project.create({ userId: owner, workspaceId: ws._id, name: 'Show' });
  const sessionId = oid();
  const take = await Recording.create({ projectId: show._id, sessionId, name: 'Take 1', duration: 600, status: 'ready' });

  // 30 posted clips: strong openings did well here, questions did not.
  const rand = rng(5);
  const outcomes = Array.from({ length: 30 }, (_, i) => {
    const hookOpen = [0, 0.4, 0.6, 0.8, 1][i % 5];
    const questionCount = Math.floor(rand() * 3);
    const truth = 2 * hookOpen - 0.8 * Math.min(1, questionCount / 2) + rand() * 0.5;
    const views = Math.round(300 * Math.exp(2 * truth));
    return {
      _id: oid(), workspaceId: ws._id, userId: owner, clipId: oid(), platform: i % 2 ? 'youtube' : 'tiktok', predictedScore: 50,
      signals: { hookOpen, hookCount: 1, questionCount, paceRatio: 1, meanConfidence: 0.9, durationSec: 30, keywordCount: 2 },
      publishedAt: new Date(Date.now() - 10 * DAY), latest: { views }, latestAt: new Date(), at7d: { views, likes: Math.round(views / 20) }, expiresAt: new Date(Date.now() + 300 * DAY),
    };
  });
  await ClipOutcome.insertMany(outcomes);

  await check('a workspace learns its own weights from its posted clips', async () => {
    forgetWorkspaceModel();
    const m = await workspaceModel(ws._id);
    assert.equal(m.learned, true);
    assert.equal(m.basis, 30);
    assert.ok(m.weights.hook > DEFAULT_WEIGHTS.hook && m.weights.questions < DEFAULT_WEIGHTS.questions, JSON.stringify(m.weights));
    const other = await workspaceModel(oid());
    assert.equal(other.learned, false);
  });

  const signals = (hookOpen: number, extra: Record<string, number> = {}) => ({ hookOpen, hookCount: hookOpen > 0.5 ? 1 : 0, paceRatio: 1, questionCount: 0, meanConfidence: 0.9, durationSec: 30, keywordCount: 1, ...extra });
  const mk = (start: number, hookOpen: number, over: Record<string, unknown> = {}) => Clip.create({
    recordingId: take._id, projectId: show._id, userId: owner, startSec: start, endSec: start + 30, transcript: `moment at ${start}`,
    title: `Moment ${start}`, score: 50, signals: signals(hookOpen), detectorVersion: 'heuristic-v2', status: 'suggested', ...over,
  });
  await Promise.all([mk(0, 1), mk(40, 0.8), mk(80, 0.6), mk(120, 0.4), mk(160, 0), mk(200, 1, { signals: signals(1, { questionCount: 2, speakers: 2, speakerTurns: 3 }) })]);

  await check('the review shows calibrated, spread-out scores with why chips and the basis', async () => {
    const { moments, basis } = await takeMomentsWithBasis(String(owner), String(take._id));
    const scores = Object.values(moments).map((v) => v.score);
    assert.equal(scores.length, 6);
    assert.ok(Math.max(...scores) - Math.min(...scores) >= 30, scores.join(','));
    assert.ok(scores.filter((s) => s >= 80).length <= 2, scores.join(','));
    assert.ok(Object.values(moments).some((v) => v.why.includes('strong opening')));
    assert.deepEqual({ clips: basis.clips, learned: basis.learned }, { clips: 30, learned: true });
    assert.ok(basis.notes.some((n) => n.startsWith('Strong openings')), basis.notes.join(' / '));
  });

  await check('a re-run clears the older detector\'s untouched suggestions only', async () => {
    const old = (start: number, over: Record<string, unknown> = {}) => Clip.create({
      recordingId: take._id, projectId: show._id, userId: owner, startSec: start + 0.5, endSec: start + 30.5, transcript: 'old', title: 'Old', score: 70,
      signals: signals(0.5), detectorVersion: 'heuristic-v1', status: 'suggested', ...over,
    });
    const [untouched, kept, trimmed, drafted] = await Promise.all([old(300), old(340, { status: 'ready' }), old(380, { adjustedStartSec: 381 }), old(420)]);
    await PublisherDraft.collection.insertOne({ clipId: drafted._id, accountId: oid(), workspaceId: ws._id, status: 'pending' });
    assert.equal(await clearSuperseded(take._id), 1);
    assert.equal(await Clip.countDocuments({ _id: untouched._id }), 0);
    assert.equal(await Clip.countDocuments({ _id: { $in: [kept._id, trimmed._id, drafted._id] } }), 3);
  });

  const words = (pairs: Array<[string, string]>) => pairs.flatMap(([who, line], i) => line.split(' ').map((text, k) => ({ start: i * 10 + k, end: i * 10 + k + 0.5, text, speaker: who })));
  const conversation = words([['Ana', 'Welcome to the show.'], ['Ben', 'Thanks for having me.']]);
  const t1 = await Transcript.create({ recordingId: take._id, language: 'en', words: conversation, fullText: 'Ana: Welcome to the show.\n\nBen: Thanks for having me.', duration: 30, speakerSource: 'tracks' });
  const take2 = await Recording.create({ projectId: show._id, sessionId, name: 'Take 2', duration: 600, status: 'ready' });
  const take3 = await Recording.create({ projectId: show._id, sessionId, name: 'Take 3', duration: 600, status: 'ready' });
  const take4 = await Recording.create({ projectId: show._id, sessionId, name: 'Take 4', duration: 600, status: 'ready' });
  await Transcript.create({ recordingId: take2._id, language: 'en', words: conversation, fullText: 'x', duration: 30, speakerSource: 'tracks' });
  await Transcript.create({ recordingId: take3._id, language: 'en', words: conversation, fullText: 'x', duration: 30, speakerSource: 'model' });
  await Transcript.create({ recordingId: take4._id, language: 'en', words: conversation, fullText: 'x', duration: 30, speakerSource: 'tracks', speakers: [{ id: 'Ben', name: 'Benjamin' }] });

  await check('naming a speaker rewrites the full text and names them in the session\'s other track takes', async () => {
    t1.set('speakers', [{ id: 'Ben', name: 'Ben Ortiz' }]);
    await t1.save();
    await refreshNamedText(t1);
    assert.equal((await Transcript.findById(t1._id))?.fullText, 'Ana: Welcome to the show.\n\nBen Ortiz: Thanks for having me.');
    assert.equal(await nameInOtherTakes(take._id, 'Ben', 'Ben Ortiz'), 1);
    const t2 = await Transcript.findOne({ recordingId: take2._id });
    assert.equal(t2?.speakers.find((s) => s.id === 'Ben')?.name, 'Ben Ortiz');
    assert.ok(t2?.fullText.includes('Ben Ortiz: Thanks'));
    assert.equal((await Transcript.findOne({ recordingId: take3._id }))?.speakers.length, 0, 'model labels are not the same person across takes');
    assert.equal((await Transcript.findOne({ recordingId: take4._id }))?.speakers[0].name, 'Benjamin', 'a name the owner chose there stays');
  });
  await check('renaming again follows the earlier name, and clearing it clears it everywhere it was copied', async () => {
    assert.equal(await nameInOtherTakes(take._id, 'Ben', 'Ben O.', 'Ben Ortiz'), 1);
    assert.equal((await Transcript.findOne({ recordingId: take2._id }))?.speakers.find((s) => s.id === 'Ben')?.name, 'Ben O.');
    assert.equal(await nameInOtherTakes(take._id, 'Ben', null, 'Ben O.'), 1);
    assert.equal((await Transcript.findOne({ recordingId: take2._id }))?.speakers.length, 0);
  });

  await closeCheckDb();
  process.stdout.write(`ai-quality-db: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch(async (e: Error) => { process.stderr.write(`${e.stack}\n`); await closeCheckDb().catch(() => undefined); process.exit(1); });
