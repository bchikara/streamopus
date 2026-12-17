/**
 * Chat peaks as an input of moment scoring, against a real Mongo
 * (services/chatPeaks.ts -> services/momentScore/takeMoments.ts, tracker
 * viral-chat-peaks):
 *
 * - a take whose saved stream chat bursts at 40-60 s: the clip holding the
 *   burst gets `chat` {atSec, ratio, count}, the "chat spiked here" chip and a
 *   higher score than the same clip signals elsewhere; quiet clips get none
 * - messages the crew removed on the platform are not counted (a spam raid is
 *   not a moment)
 * - another session using the SAME take id (made by a browser) adds nothing
 * - the baseline is the session's: a second take's quiet chat counts in it
 * - GET /api/recordings/:id/chat-peaks answers the peaks in seconds
 * - a take without chat: no chat signal, scores unchanged
 *
 *   run:   npx tsx src/services/__checks__/chat-peaks-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI's server). Own database and own
 *          throwaway redis-server; both are gone at the end.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import mongoose from 'mongoose';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => { const port = (srv.address() as net.AddressInfo).port; srv.close(() => resolve(port)); });
  });
}

async function throwawayRedis(): Promise<ChildProcess> {
  if (spawnSync('redis-server', ['--version']).status !== 0) throw new Error('redis-server is not installed; this check never uses a shared Redis');
  const port = await freePort();
  const child = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.REDIS_PORT = String(port);
  for (let i = 0; i < 50; i++) {
    const up = await new Promise<boolean>((r) => { const s = net.connect(port, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); });
    if (up) return child;
    await pause(100);
  }
  throw new Error('throwaway redis did not start');
}

process.env.MONGODB_URI = checkDbUri('chat-peaks');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';

const TAKE = 'browser-made-take-id';
const SIGNALS = { paceRatio: 1, hookCount: 0, questionCount: 0, meanConfidence: 0.9, durationSec: 15, hookOpen: 0, keywordCount: 1 };

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('chat-peaks');
  try {
    const { default: Session } = await import('../../models/Session');
    const { Recording, Project } = await import('../../models/Project');
    const { Clip } = await import('../../models/Clip');
    const { StreamChatMessage } = await import('../../models/StreamChatMessage');
    const { takeMomentsWithBasis } = await import('../momentScore/takeMoments');
    const { getTakeChatPeaks } = await import('../../controllers/takeChatController');

    const id = () => new mongoose.Types.ObjectId();
    const user = id();
    const project = await Project.create({ name: 'Show', userId: user });
    const mkSession = () => Session.create({ name: 'Live', userId: user, projectId: project._id, date: new Date(), startTime: '10:00', endTime: '11:00', status: 'ended' });
    const s = await mkSession();
    const other = await mkSession();
    const rec = await Recording.create({ name: 'Take 1', projectId: project._id, userId: user, sessionId: s._id, tempRecordingId: TAKE, status: 'ready', duration: 300 });
    await Recording.create({ name: 'Take 2', projectId: project._id, userId: user, sessionId: s._id, tempRecordingId: 'take-2', status: 'ready', duration: 300 });

    let n = 0;
    const msg = (sessionId: unknown, takeId: string, takeMs: number, extra: Record<string, unknown> = {}) =>
      ({ sessionId, userId: user, takeId, takeMs, mid: `m${n++}`, platform: 'twitch', author: 'V', text: 'hi', at: new Date(), ...extra });
    const rows: Array<Record<string, unknown>> = [];
    for (let ms = 0; ms < 300_000; ms += 15_000) rows.push(msg(s._id, TAKE, ms));
    for (let ms = 0; ms < 300_000; ms += 15_000) rows.push(msg(s._id, 'take-2', ms));
    for (let k = 0; k < 14; k++) rows.push(msg(s._id, TAKE, 41_000 + k * 600));
    // A raid the crew removed at 200 s, and the other session's burst at 120 s on the same take id: neither counts.
    for (let k = 0; k < 30; k++) rows.push(msg(s._id, TAKE, 200_000 + k * 100, { removed: 'ban' }));
    for (let k = 0; k < 30; k++) rows.push(msg(other._id, TAKE, 120_000 + k * 100));
    await StreamChatMessage.insertMany(rows);

    const clip = (start: number, end: number) => Clip.create({
      recordingId: rec._id, projectId: project._id, userId: user, startSec: start, endSec: end, transcript: 'words', title: 'Clip', score: 50,
      signals: { ...SIGNALS, durationSec: end - start }, status: 'suggested', detectorVersion: 'heuristic-v2',
    });
    const hot = await clip(30, 45);
    const quiet = await clip(90, 105);
    const otherBurst = await clip(110, 125);
    const raided = await clip(190, 205);

    const { moments } = await takeMomentsWithBasis(String(user), String(rec._id));
    const h = moments[String(hot._id)];
    const q = moments[String(quiet._id)];
    check(Boolean(h?.chat) && h.chat?.atSec === 40 && (h.chat?.count ?? 0) >= 14, 'the clip holding the burst has the chat peak', h?.chat);
    check(h?.why.includes('chat spiked here') === true, 'and the "chat spiked here" chip', h?.why);
    check((h?.score ?? 0) > (q?.score ?? 0), 'and scores above the same clip in a quiet stretch', [h?.score, q?.score]);
    check(!q?.chat && !q?.why.includes('chat spiked here'), 'a quiet clip has no chat signal', q);
    check(!moments[String(otherBurst._id)]?.chat, 'another session\'s chat on the same take id adds nothing');
    check(!moments[String(raided._id)]?.chat, 'removed messages are not a peak');
    const baseline = Number(((40 + 14) / 60).toFixed(2));
    check(Math.abs((h?.chat?.ratio ?? 0) - Number((15 / baseline).toFixed(1))) < 0.25, 'the baseline is the whole session\'s recorded chat', [h?.chat?.ratio, baseline]);

    // The editor's endpoint.
    const out: { status: number; body: Record<string, unknown> } = { status: 200, body: {} };
    const res = { status(c: number) { out.status = c; return this; }, json(b: Record<string, unknown>) { out.body = b; return this; } };
    const req = { user: { userId: String(user) }, params: { id: String(rec._id) }, method: 'GET' };
    await getTakeChatPeaks(req as never, res as never);
    const peaks = out.body.peaks as Array<{ at: number; end: number; count: number; ratio: number }> | undefined;
    check(out.status === 200 && peaks?.length === 1 && peaks[0].at === 40, 'GET chat-peaks answers the one peak in seconds', out);
    const stranger = { ...req, user: { userId: String(id()) } };
    const out2 = { status: 200, body: {} as Record<string, unknown> };
    await getTakeChatPeaks(stranger as never, { status(c: number) { out2.status = c; return this; }, json(b: Record<string, unknown>) { out2.body = b; return this; } } as never);
    check(out2.status === 404, 'someone outside the show gets 404', out2.status);

    // A take with no chat: no signal, no change.
    const silent = await Recording.create({ name: 'Take 3', projectId: project._id, userId: user, sessionId: s._id, tempRecordingId: 'take-3', status: 'ready', duration: 60 });
    const c3 = await Clip.create({ recordingId: silent._id, projectId: project._id, userId: user, startSec: 30, endSec: 45, transcript: 'words', title: 'Clip', score: 50,
      signals: { ...SIGNALS }, status: 'suggested', detectorVersion: 'heuristic-v2' });
    const m3 = (await takeMomentsWithBasis(String(user), String(silent._id))).moments[String(c3._id)];
    check(!m3?.chat && m3?.score === q?.score, 'a take with no chat scores as before', [m3?.score, q?.score]);
  } finally {
    await closeCheckDb();
    redis.kill();
  }
  process.stdout.write(`chat-peaks-db: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e: unknown) => { process.stdout.write(`FAIL threw: ${(e as Error).stack}\n`); process.exit(1); });
