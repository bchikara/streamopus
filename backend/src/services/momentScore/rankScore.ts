import mongoose from 'mongoose';
import { Clip } from '../../models/Clip';
import { takeMoments } from './takeMoments';
import { logger } from '../../utils/logger';

/**
 * The one score a clip is ranked and judged by: the clip score the review
 * shows (takeMoments): the detector's signals under the workspace's learned
 * weights, calibrated 0-100 (utils/clipScoreModel, tracker clip-score-learns),
 * with the AI moment read as one more signal when the take was scored and the
 * read still matches the clip's words and cut (`scoreBy: 'ai'`). Clips without
 * signals keep their stored Clip.score. Used by the Publisher
 * (which clips to draft) and by post results (the prediction a post is judged
 * against, SocialPost.clipScore and ClipOutcome.predictedScore).
 */

type Id = mongoose.Types.ObjectId;
export type ScoreBy = 'ai' | 'detector';

export async function rankScores<T extends { _id: Id; userId: Id; score: number }>(clips: T[], recordingId: Id | string): Promise<Array<T & { scoreBy: ScoreBy }>> {
  const users = [...new Set(clips.map((c) => String(c.userId)))];
  // A take whose AI reads cannot be checked (a malformed clip, no transcript) ranks by Clip.score rather than failing the caller.
  const read = (u: string) => takeMoments(u, String(recordingId)).catch((e: Error) => {
    logger.warn('Moment scores could not be read; using the detector score', { recordingId: String(recordingId), error: e.message });
    return {};
  });
  const views = Object.assign({}, ...(await Promise.all(users.map(read)))) as Awaited<ReturnType<typeof takeMoments>>;
  return clips.map((c) => {
    const v = views[String(c._id)];
    if (!v) return { ...c, scoreBy: 'detector' as const };
    return { ...c, score: v.score, scoreBy: v.source === 'ai' ? 'ai' as const : 'detector' as const };
  });
}

/** One clip's rank score (undefined when the clip is gone). */
export async function rankScoreOf(clipId: string): Promise<number | undefined> {
  if (!mongoose.Types.ObjectId.isValid(clipId)) return undefined;
  const c = await Clip.findById(clipId).select('userId recordingId score').lean<{ _id: Id; userId: Id; recordingId: Id; score: number }>();
  if (!c || typeof c.score !== 'number') return undefined;
  return (await rankScores([c], c.recordingId))[0].score;
}
