import mongoose from 'mongoose';
import { Clip } from '../../models/Clip';
import { takeMoments } from './takeMoments';
import { logger } from '../../utils/logger';

/**
 * The one score a clip is ranked and judged by: the AI moment score
 * (viral-llm-scoring) when the take was scored and the read still matches the
 * clip's words and cut (takeMoments, the same rule as the review), else the
 * detector's Clip.score. Both are 0-100 on the same scale, so thresholds keep
 * their meaning whichever it is; nothing is rescaled. Used by the Publisher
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
    return v?.source === 'ai' ? { ...c, score: v.score, scoreBy: 'ai' as const } : { ...c, scoreBy: 'detector' as const };
  });
}

/** One clip's rank score (undefined when the clip is gone). */
export async function rankScoreOf(clipId: string): Promise<number | undefined> {
  if (!mongoose.Types.ObjectId.isValid(clipId)) return undefined;
  const c = await Clip.findById(clipId).select('userId recordingId score').lean<{ _id: Id; userId: Id; recordingId: Id; score: number }>();
  if (!c || typeof c.score !== 'number') return undefined;
  return (await rankScores([c], c.recordingId))[0].score;
}
