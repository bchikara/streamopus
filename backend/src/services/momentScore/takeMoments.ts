import mongoose from 'mongoose';
import { Clip } from '../../models/Clip';
import { Transcript } from '../../models/Transcript';
import { effectiveClip } from '../clipAdjustService';
import { llmAvailable, LLM_UNAVAILABLE_MESSAGE, type LlmClient } from '../llm';
import type { LabelWord } from '../../utils/momentLabels';
import { aiScoreMoments, MOMENT_MAX_CANDIDATES } from './momentAi';
import { candidateOf, momentKey, viewOf, wordsIn, type MomentClip, type MomentView } from './momentView';
import { basisOf, modelForProject, type ScoreBasis } from '../clipScore/workspaceModel';
import type { ScoreSignals, ScoreWeights } from '../../utils/clipScoreModel';
import { takeChatPeaks } from '../chatPeaks';
import { peakForClip } from '../../utils/chatPeaks';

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
  score: number; transcript: string; reasons?: string[]; status: string; detectorVersion?: string; projectId?: mongoose.Types.ObjectId;
  signals?: ScoreSignals & { av?: Partial<Record<string, number>> };
  moment?: MomentClip['moment'];
}

interface Loaded { clip: MomentClip; words: LabelWord[]; key: string; status: string; projectId?: mongoose.Types.ObjectId }

/** The take's video candidates of this user with their words and cache keys, best detector score first. */
async function loadTake(userId: string, recordingId: string): Promise<Loaded[]> {
  if (!mongoose.Types.ObjectId.isValid(recordingId)) return [];
  const rows = await Clip.find({ recordingId, userId, kind: { $ne: 'audiogram' } })
    .select('startSec endSec adjustedStartSec adjustedEndSec score transcript reasons status signals moment projectId detectorVersion')
    .sort({ score: -1 }).lean<ClipRow[]>();
  if (!rows.length) return [];
  const [transcript, chat] = await Promise.all([
    Transcript.findOne({ recordingId }).select('words').lean<{ words?: LabelWord[] }>(),
    // Chat peaks of the take (tracker viral-chat-peaks): a signal for every candidate that holds one.
    takeChatPeaks(recordingId),
  ]);
  const all = (transcript?.words ?? []).map((w) => ({ start: w.start, end: w.end, text: w.text, speaker: w.speaker }));
  return rows.map((r) => {
    const cut = effectiveClip(r);
    const peak = peakForClip(cut.startSec, cut.endSec, chat.peaks);
    const clip: MomentClip = {
      id: String(r._id), startSec: cut.startSec, endSec: cut.endSec, score: r.score, transcript: r.transcript,
      reasons: r.reasons, av: r.signals?.av, moment: r.moment,
      ...(peak ? { chat: { atSec: peak.atMs / 1000, ratio: peak.ratio, count: peak.count } } : {}),
      // Hand-made selections carry the detector's signals too, but their stored score is the person's choice of span.
      ...(r.signals && r.detectorVersion?.startsWith('heuristic') ? { signals: r.signals } : {}),
    };
    const words = wordsIn(all, cut.startSec, cut.endSec);
    return { clip, words, key: momentKey(cut.startSec, cut.endSec, words, r.transcript), status: r.status, projectId: r.projectId };
  });
}

const viewsOf = (loaded: ReadonlyArray<Loaded>, weights?: ScoreWeights): Record<string, MomentView> =>
  Object.fromEntries(loaded.map((l) => [l.clip.id, viewOf(l.clip, l.words, l.key, weights)]));

/** The take's workspace model (all of a take's clips share one show). */
const modelOf = (loaded: ReadonlyArray<Loaded>) => modelForProject(loaded[0]?.projectId);

/** What the review shows for each candidate of the take, by clip id, and what the scores are based on. */
export async function takeMomentsWithBasis(userId: string, recordingId: string): Promise<{ moments: Record<string, MomentView>; basis: ScoreBasis }> {
  const loaded = await loadTake(userId, recordingId);
  const model = await modelOf(loaded);
  return { moments: viewsOf(loaded, model.weights), basis: basisOf(model) };
}

export async function takeMoments(userId: string, recordingId: string): Promise<Record<string, MomentView>> {
  return (await takeMomentsWithBasis(userId, recordingId)).moments;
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
  const weights = (await modelOf(loaded)).weights;
  if (!stale.length) return { moments: viewsOf(loaded, weights), scored: 0, cached: pool.length };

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
  return { moments: viewsOf(loaded, weights), scored: ops.length, cached: pool.length - stale.length };
}
