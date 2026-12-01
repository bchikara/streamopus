import type mongoose from 'mongoose';
import { ClipOutcome, PostMetricSnapshot } from '../../../models/PostMetrics';

/**
 * Results go with what they describe (docs/legal/DATA_RETENTION.md): a
 * removed post, its maker's deleted account, a removed workspace. Without
 * any of those they expire with the post (`expiresAt`).
 */

type Id = mongoose.Types.ObjectId;

export async function deleteMetricsOf(by: { postIds?: unknown[]; userId?: Id; workspaceIds?: Id[] }): Promise<void> {
  const filters: Array<Record<string, unknown>> = [];
  if (by.postIds?.length) filters.push({ snap: { postId: { $in: by.postIds } }, outcome: { _id: { $in: by.postIds } } });
  if (by.userId) filters.push({ snap: { userId: by.userId }, outcome: { userId: by.userId } });
  if (by.workspaceIds?.length) filters.push({ snap: { workspaceId: { $in: by.workspaceIds } }, outcome: { workspaceId: { $in: by.workspaceIds } } });
  for (const f of filters) {
    await Promise.all([
      PostMetricSnapshot.deleteMany(f.snap as Record<string, unknown>),
      ClipOutcome.deleteMany(f.outcome as Record<string, unknown>),
    ]);
  }
}
