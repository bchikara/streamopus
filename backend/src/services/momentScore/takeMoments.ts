import mongoose from 'mongoose';
import { Clip } from '../../models/Clip';
import { Transcript } from '../../models/Transcript';
import { effectiveClip } from '../clipAdjustService';
import { llmAvailable, LLM_UNAVAILABLE_MESSAGE, type LlmClient } from '../llm';
import type { LabelWord } from '../../utils/momentLabels';
import { aiScoreMoments, MOMENT_MAX_CANDIDATES } from './momentAi';
import { candidateOf, momentKey, viewOf, wordsIn, type MomentClip, type MomentView } from './momentView';

/**
 * Moment labels and scores for one take's clip candidates (GET and POST
 * /api/clips/moments). The AI read is stored on the clip (`Clip.moment`), so
 * it goes wherever the clip goes: deleted with it, the recording and the
 * account, and included in the account export.
 */

export type MomentAiState = { state: 'ready' } | { state: 'not-set-up'; message: string };
export const momentAiState = (): MomentAiState => (llmAvailable() ? { state: 'ready' } : { state: 'not-set-up', message: LLM_UNAVAILABLE_MESSAGE });

interface ClipRow {
  _id: mongoose.Types.ObjectId;
  startSec: number; endSec: number; adjustedStartSec?: number; adjustedEndSec?: number;
  score: number; transcript: string; reasons?: string[]; status: string;
  signals?: { av?: Partial<Record<string, number>> };
  moment?: MomentClip['moment'];
}

interface Loaded { clip: MomentClip; words: LabelWord[]; key: string; status: string }

/** The take's video candidates of this user with their words and cache keys, best detector score first. */
async function loadTake(userId: string, recordingId: string): Promise<Loaded[]> {
  if (!mongoose.Types.ObjectId.isValid(recordingId)) return [];
  const rows = await Clip.find({ recordingId, userId, kind: { $ne: 'audiogram' } })
    .select('startSec endSec adjustedStartSec adjustedEndSec score transcript reasons status signals.av moment')
    .sort({ score: -1 }).lean<ClipRow[]>();
  if (!rows.length) return [];
  const transcript = await Transcript.findOne({ recordingId }).select('words').lean<{ words?: LabelWord[] }>();
  const all = (transcript?.words ?? []).map((w) => ({ start: w.start, end: w.end, text: w.text, speaker: w.speaker }));
  return rows.map((r) => {
    const cut = effectiveClip(r);
    const clip: MomentClip = {
      id: String(r._id), startSec: cut.startSec, endSec: cut.endSec, score: r.score, transcript: r.transcript,
      reasons: r.reasons, av: r.signals?.av, moment: r.moment,
    };
    const words = wordsIn(all, cut.startSec, cut.endSec);
    return { clip, words, key: momentKey(cut.startSec, cut.endSec, words, r.transcript), status: r.status };
  });
}

const viewsOf = (loaded: ReadonlyArray<Loaded>): Record<string, MomentView> =>
  Object.fromEntries(loaded.map((l) => [l.clip.id, viewOf(l.clip, l.words, l.key)]));

/** What the review shows for each candidate of the take, by clip id. */
export async function takeMoments(userId: string, recordingId: string): Promise<Record<string, MomentView>> {
  return viewsOf(await loadTake(userId, recordingId));
}

export interface ScoreResult { moments: Record<string, MomentView>; scored: number; cached: number }

/**
 * Scores the take's best candidates that have no up-to-date AI read, stores
 * the reads, and returns every candidate's view. Throws LlmError from the client.
 */
export async function scoreTake(llm: LlmClient, userId: string, recordingId: string): Promise<ScoreResult> {
  const loaded = await loadTake(userId, recordingId);
  const pool = loaded.filter((l) => l.status !== 'discarded').slice(0, MOMENT_MAX_CANDIDATES);
  const stale = pool.filter((l) => l.clip.moment?.key !== l.key);
  if (!stale.length) return { moments: viewsOf(loaded), scored: 0, cached: pool.length };

  // Short ids for the model; it answers with these and nothing else.
  const byAlias = new Map(stale.map((l, i) => [`m${i + 1}`, l]));
  const answers = await aiScoreMoments(llm, userId, [...byAlias].map(([alias, l]) => candidateOf(alias, l.clip, l.words)));
  const scoredAt = new Date();
  const ops = answers.flatMap((a) => {
    const l = byAlias.get(a.id);
    if (!l) return [];
    const moment = { label: a.label, score: a.score, reason: a.reason, hook: a.hook, key: l.key, model: a.model, scoredAt };
    l.clip.moment = moment;
    return [{ updateOne: { filter: { _id: new mongoose.Types.ObjectId(l.clip.id), userId }, update: { $set: { moment } } } }];
  });
  if (ops.length) await Clip.bulkWrite(ops);
  return { moments: viewsOf(loaded), scored: ops.length, cached: pool.length - stale.length };
}
