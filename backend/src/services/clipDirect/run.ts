import { randomBytes } from 'crypto';
import mongoose from 'mongoose';
import { Project, Recording } from '../../models/Project';
import { Transcript, type ITranscriptWord } from '../../models/Transcript';
import Marker from '../../models/Marker';
import { getLlm, LlmError, LLM_UNAVAILABLE_MESSAGE } from '../llm';
import { canInProject } from '../workspaceAccess';
import { keptAvEvents } from '../avSignals/takeSignals';
import { parseAvWeights } from '../../utils/clipAvScore';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { comingSoon } from '../../utils/comingSoon';
import { parsePrompt, sentencesOf, type PromptPlan } from '../../utils/clipPrompt';
import type { AvInput } from '../clipDetectionService';
import { directedCandidates, pickBest, type DirectedCandidate, type DirectOptions } from './directed';
import { aiJudgeCandidates, DIRECT_MAX_CANDIDATES, MIN_AI_RELEVANCE } from './directedAi';
import { saveClips, type DirectedRow } from './save';

/**
 * A directed clip run (POST /api/clips/direct): the person's prompt, length
 * range and count over one take. With AI set up the model judges a pool of
 * candidates (the prompt's word matches plus the detector's best); without
 * it, or when it fails, the transcript's words decide (clipPrompt.ts) and
 * the run says so in plain words. Answers in the request: the take's words
 * and its kept sound and picture moments are read, nothing is measured or
 * cut, so it takes seconds (a minute at most with AI on a long take).
 */

export class DirectError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export interface DirectRun { id: string; mode: 'ai' | 'keyword'; prompt: string; minSec: number; maxSec: number; count: number; note?: string }

export const directAiState = (): { state: 'ready' } | { state: 'not-set-up'; message: string } => (
  getLlm().available ? { state: 'ready' } : { state: 'not-set-up', message: comingSoon('AI search for clips') });

const KEYWORD_NOTE = `Matched by words in the transcript. ${comingSoon('AI search for clips')}`;

interface Take { recordingId: string; projectId: mongoose.Types.ObjectId; ownerId: mongoose.Types.ObjectId; words: ITranscriptWord[]; duration: number; marks: number[]; av: AvInput }

/** The take the person may edit, with its words, marks and kept moments. */
export async function loadTake(userId: string, recordingId: unknown): Promise<Take> {
  if (typeof recordingId !== 'string' || !/^[a-f0-9]{24}$/.test(recordingId)) throw new DirectError(400, 'recordingId is required');
  const rec = await Recording.findById(recordingId).select('projectId tempRecordingId').lean<{ _id: mongoose.Types.ObjectId; projectId: mongoose.Types.ObjectId; tempRecordingId?: string }>();
  if (!rec || !(await canInProject(userId, rec.projectId, 'edit'))) throw new DirectError(404, 'Recording not found');
  const project = await Project.findById(rec.projectId).select('userId').lean<{ userId: mongoose.Types.ObjectId }>();
  const transcript = await Transcript.findOne({ recordingId }).select('words duration').lean<{ words?: ITranscriptWord[]; duration?: number }>();
  if (!project || !transcript?.words?.length) throw new DirectError(409, 'This recording has no transcript yet. Clips are found from its words.');
  const marks = rec.tempRecordingId ? (await Marker.find({ takeId: rec.tempRecordingId }).select('atMs').lean<Array<{ atMs: number }>>()).map((m) => m.atMs / 1000) : [];
  const words = transcript.words;
  const duration = transcript.duration || words[words.length - 1].end;
  const av: AvInput = { events: env.CLIP_AV_SIGNALS ? await keptAvEvents(recordingId, words) : [], weights: parseAvWeights(env.CLIP_AV_WEIGHTS) };
  return { recordingId, projectId: rec.projectId, ownerId: project.userId, words, duration, marks, av };
}

/** The AI's pick of the pool: only what it calls relevant enough, with lines it quoted from the words. */
async function aiPicks(userId: string, take: Take, plan: PromptPlan, opts: DirectOptions): Promise<DirectedRow[]> {
  const matched = directedCandidates(take.words, take.duration, plan, opts, 16, take.marks, take.av);
  const best = directedCandidates(take.words, take.duration, parsePrompt(''), opts, DIRECT_MAX_CANDIDATES, take.marks, take.av);
  const pool = pickBest([...matched.map((c) => ({ ...c, rank: c.rank + 100 })), ...best], DIRECT_MAX_CANDIDATES);
  const answers = await aiJudgeCandidates(getLlm(), userId, plan.raw, pool.map((c, i) => ({ id: `m${i + 1}`, text: c.transcript, durationSec: c.endSec - c.startSec })));
  const sentences = sentencesOf(take.words);
  const rows: DirectedRow[] = [];
  answers.forEach((a) => {
    const c = pool[Number(a.id.slice(1)) - 1];
    if (!c || !a.relevant || a.relevance < MIN_AI_RELEVANCE) return;
    const lines = a.lines.map((text) => ({ text, atSec: sentences.find((s) => s.text.toLowerCase().includes(text.toLowerCase().slice(0, 24)) && s.startSec >= c.startSec - 0.5)?.startSec ?? c.startSec }));
    rows.push({ ...c, relevance: a.relevance, lines, terms: c.terms, reason: a.reason, rank: a.relevance * 0.65 + c.score * 0.35 });
  });
  return pickBest(rows, opts.count);
}

function keywordPicks(take: Take, plan: PromptPlan, opts: DirectOptions): DirectedCandidate[] {
  return directedCandidates(take.words, take.duration, plan, opts, opts.count, take.marks, take.av);
}

async function choose(userId: string, take: Take, plan: PromptPlan, opts: DirectOptions): Promise<{ rows: DirectedRow[]; mode: 'ai' | 'keyword'; note?: string }> {
  if (!plan.raw) return { rows: keywordPicks(take, plan, opts), mode: 'keyword' };
  if (!getLlm().available) return { rows: keywordPicks(take, plan, opts), mode: 'keyword', note: KEYWORD_NOTE };
  try {
    return { rows: await aiPicks(userId, take, plan, opts), mode: 'ai' };
  } catch (error) {
    if (!(error instanceof LlmError)) throw error;
    logger.warn('Directed clips: AI not used', { code: error.code });
    const why = error.code === 'limit' ? "This month's AI allowance is used up." : error.code === 'unavailable' ? LLM_UNAVAILABLE_MESSAGE : 'AI search did not answer just now.';
    return { rows: keywordPicks(take, plan, opts), mode: 'keyword', note: `${why} Matched by words in the transcript instead.` };
  }
}

export async function runDirected(userId: string, recordingId: unknown, opts: DirectOptions): Promise<{ run: DirectRun; clipIds: string[] }> {
  const take = await loadTake(userId, recordingId);
  const plan = parsePrompt(opts.prompt);
  const { rows, mode, note } = await choose(userId, take, plan, opts);
  const id = randomBytes(8).toString('hex');
  const clipIds = await saveClips(take, rows, { runId: id, prompt: plan.raw, source: mode });
  const empty = rows.length ? undefined : plan.raw ? `No moments about "${plan.raw}" found in this take. Try other words or a wider length.` : 'No moments of that length found in this take.';
  const run: DirectRun = { id, mode, prompt: plan.raw, minSec: opts.minSec, maxSec: opts.maxSec, count: opts.count, ...(note || empty ? { note: [empty, note].filter(Boolean).join(' ') } : {}) };
  logger.info('Directed clip run', { recordingId: take.recordingId, mode, found: rows.length, asked: opts.count });
  return { run, clipIds };
}
