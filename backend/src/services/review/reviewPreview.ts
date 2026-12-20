import type { Request } from 'express';
import { Export } from '../../models/Project';
import { logger } from '../../utils/logger';
import { notify } from '../notify';
import { createShare } from './shares';
import { exportTarget } from './targets';

/**
 * "Send for review" on an edit that has not been exported yet (Riverside,
 * Kapwing and CapCut share a work-in-progress edit). Decision (owner sign-off,
 * docs/OPEN_QUESTIONS or the report): a quick low-res PREVIEW RENDER through
 * the normal export pipeline, not the edit document played live on the review
 * page. Why: the review page, comments mapped to the edit's source axis,
 * approvals by hash and the share link all already work on an export; a live
 * player would have to re-implement every effect the renderer draws, and a
 * reviewer would see something different from the final.
 * The preset: 720p H.264, quality "small" (fastest, smallest), the edit as
 * saved now. When it is ready a review link (comment access, the asked
 * expiry) is made by itself and its maker is told with the link.
 */

export const PREVIEW_PRESET = { kind: 'video', resolution: '720p', quality: 'small' } as const;

export interface ReviewShareAsk { access: 'comment' | 'view'; expiresInDays: number | null }

/** The request body for createExport: the preview preset, keeping only the edit's revision and the link's choices. */
export function previewBody(req: Request): Record<string, unknown> {
  const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const access = b.access === 'view' ? 'view' : 'comment';
  const days = [1, 7, 30].includes(Number(b.expiresInDays)) ? Number(b.expiresInDays) : null;
  return { ...PREVIEW_PRESET, ...(typeof b.rev === 'number' ? { rev: b.rev } : {}), forReview: { access, expiresInDays: days } satisfies ReviewShareAsk };
}

/** The export finished: make its review link once and tell whoever asked. Resolves always. */
export async function shareReviewPreview(exportId: unknown): Promise<string | null> {
  try {
    const row = await Export.findOneAndUpdate({ _id: exportId, 'reviewShare.access': { $exists: true }, 'reviewShare.linkId': { $exists: false }, status: { $in: ['ready', 'completed'] } }, { $set: { 'reviewShare.claimedAt': new Date() } }, { new: true })
      .select('userId editId name reviewShare').lean<{ _id: unknown; userId: unknown; editId?: unknown; name: string; reviewShare: ReviewShareAsk & { claimedAt?: Date } }>();
    if (!row) return null;
    const t = await exportTarget(String(row._id));
    if (!t) return null;
    const days = row.reviewShare.expiresInDays;
    const made = await createShare(t, 'export', { access: row.reviewShare.access, expiresAt: days ? new Date(Date.now() + days * 86_400_000) : null, password: null, allowDownload: false, stack: true });
    if ('error' in made) { logger.warn('Review preview link not made', { exportId: String(row._id), error: made.error }); return null; }
    await Export.updateOne({ _id: row._id }, { $set: { 'reviewShare.linkId': made.share._id } });
    await notify(String(row.userId), 'export_ready', {
      title: `The review preview of ${row.name} is ready`, body: 'A review link was made. Open it to copy and send it.',
      link: `/review/${made.token}`, dedupeKey: `review_preview:${String(row._id)}`,
    });
    return made.token;
  } catch (error) {
    logger.warn('Review preview share failed', { error: (error as Error).message });
    return null;
  }
}
