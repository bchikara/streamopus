import type { Request } from 'express';
import { Export } from '../../models/Project';
import { logger } from '../../utils/logger';
import { notify } from '../notify';
import { createShare } from './shares';
import { exportTarget } from './targets';
import { memberProjectAccess } from '../workspaceAccess';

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

const SHARE_DAYS = [1, 7, 30] as const;

/**
 * The request for a review preview, checked (security review 2026-12-21):
 * `access` comment | view (absent = comment), `expiresInDays` 1 | 7 | 30 |
 * null (absent = none); anything else is refused, never coerced. The body
 * handed to createExport is the preset and the revision only; the link's
 * choices travel beside it as a trusted value (`res.locals.reviewShare`), so
 * an ordinary export request can never attach one.
 */
export function previewRequest(req: Request): { ok: true; body: Record<string, unknown>; share: ReviewShareAsk } | { ok: false; message: string } {
  const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  if (b.access !== undefined && b.access !== 'comment' && b.access !== 'view') return { ok: false, message: "Access must be 'comment' or 'view'." };
  const days = b.expiresInDays;
  if (days !== undefined && days !== null && !(SHARE_DAYS as readonly unknown[]).includes(days)) return { ok: false, message: 'Expiry must be 1, 7 or 30 days, or none.' };
  const share: ReviewShareAsk = { access: b.access === 'view' ? 'view' : 'comment', expiresInDays: typeof days === 'number' ? days : null };
  return { ok: true, body: { ...PREVIEW_PRESET, ...(typeof b.rev === 'number' ? { rev: b.rev } : {}) }, share };
}

/**
 * May this person make a review link for this edit's show? The same rule as
 * POST /api/shares (a full account who may edit the show, here checked by
 * createExport), and never a guest on the show (services/access/guests.ts:
 * guests do not hand the team's work to outsiders).
 */
export async function mayShareFromShow(userId: string, projectId: unknown): Promise<boolean> {
  return (await memberProjectAccess(userId, projectId, 'edit')).ok;
}

/** The export finished: make its review link once and tell whoever asked. Resolves always. */
export async function shareReviewPreview(exportId: unknown): Promise<string | null> {
  try {
    const row = await Export.findOneAndUpdate({ _id: exportId, 'reviewShare.access': { $exists: true }, 'reviewShare.linkId': { $exists: false }, status: { $in: ['ready', 'completed'] } }, { $set: { 'reviewShare.claimedAt': new Date() } }, { new: true })
      .select('userId editId name reviewShare').lean<{ _id: unknown; userId: unknown; editId?: unknown; name: string; reviewShare: ReviewShareAsk & { claimedAt?: Date } }>();
    if (!row) return null;
    const t = await exportTarget(String(row._id));
    if (!t) return null;
    // Checked again when the link is made: the maker may have lost access (or become only a guest) while it rendered.
    if (!(await mayShareFromShow(String(row.userId), t.projectId))) { logger.warn('Review preview link not made: no longer allowed', { exportId: String(row._id) }); return null; }
    const days = row.reviewShare.expiresInDays;
    const made = await createShare(t, 'export', { access: row.reviewShare.access, expiresAt: days ? new Date(Date.now() + days * 86_400_000) : null, password: null, allowDownload: false, stack: false });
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
