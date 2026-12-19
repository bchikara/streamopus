import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Edit, Project } from '../../models/Project';
import { ReviewPresence } from '../../models/ReviewPresence';
import { NOT_TRASHED } from '../../utils/trashRules';
import { cleanReviewerName } from '../../utils/reviewToken';
import { logger } from '../../utils/logger';
import { editRoomName } from '../editRoom';
import { socketRef } from '../socketRef';
import type { Opened } from '../../controllers/reviewController';

/**
 * Who is watching a review link, shown in the editor's presence list next to
 * the people editing (tracker collab-coediting, phase 2; Google Docs lists
 * link viewers in the same avatar row as editors). The review page sends a
 * heartbeat while open (`POST /api/review/:token/here`), and one with
 * `gone` when it closes; a row lives a minute past the last beat (TTL). An
 * export's link shows in its edit's room; a take's link in every edit of
 * that take. Editors never get an account id or browser key: `key` is a
 * hash per link.
 */

export interface ReviewViewer { key: string; name: string; signedIn: boolean }

/** A viewer counts as here this long after their last beat (the page beats every 20 s). */
export const HERE_MS = 50_000;
const MAX_EDITS = 50;
const MAX_LISTED = 20;

const hashKey = (shareId: string, raw: string) => crypto.createHash('sha256').update(`rv:${shareId}:${raw}`).digest('hex').slice(0, 16);

/** The edits a link shows. */
async function editsOf(o: Opened): Promise<mongoose.Types.ObjectId[]> {
  if (o.share.kind === 'export') return o.target.editId ? [o.target.editId] : [];
  const rows = await Edit.find({ recordingId: o.target.recordingId, ...NOT_TRASHED }).select('_id').limit(MAX_EDITS).lean<Array<{ _id: mongoose.Types.ObjectId }>>();
  return rows.map((r) => r._id);
}

/** Who this visitor is, as editors may see them; null when a reviewer without a browser key. */
function viewerOf(o: Opened, body: unknown): { raw: string; viewer: ReviewViewer } | null {
  const shareId = String(o.share._id);
  if (o.actor.kind === 'reviewer') {
    if (!o.actor.reviewerId) return null;
    const name = cleanReviewerName((body as { name?: unknown } | null)?.name) ?? '';
    return { raw: `r:${o.actor.reviewerId}`, viewer: { key: hashKey(shareId, `r:${o.actor.reviewerId}`), name, signedIn: false } };
  }
  return { raw: `u:${o.actor.userId}`, viewer: { key: hashKey(shareId, `u:${o.actor.userId}`), name: o.userName ?? '', signedIn: true } };
}

async function tell(editIds: mongoose.Types.ObjectId[], projectId: mongoose.Types.ObjectId, viewer: ReviewViewer, gone: boolean): Promise<void> {
  const io = socketRef();
  if (!io || editIds.length === 0) return;
  const project = await Project.findById(projectId).select('workspaceId userId').lean<{ workspaceId?: unknown; userId?: unknown }>();
  if (!project) return;
  for (const id of editIds) io.to(editRoomName(project, String(id))).emit('edit:viewer', { editId: String(id), viewer, gone });
}

/** A heartbeat (or `gone`) from a review page. */
export async function markReviewer(o: Opened, body: unknown): Promise<void> {
  const who = viewerOf(o, body);
  if (!who) return;
  const gone = (body as { gone?: unknown } | null)?.gone === true;
  const editIds = await editsOf(o);
  if (gone) await ReviewPresence.deleteOne({ shareId: o.share._id, key: who.raw });
  else {
    await ReviewPresence.updateOne({ shareId: o.share._id, key: who.raw }, {
      $set: { name: who.viewer.name, signedIn: who.viewer.signedIn, editIds, seenAt: new Date() },
    }, { upsert: true });
  }
  try { await tell(editIds, o.target.projectId, who.viewer, gone); } catch (error) { logger.warn('review presence notice failed', { error: (error as Error).message }); }
}

interface Row { shareId: mongoose.Types.ObjectId; key: string; name?: string; signedIn?: boolean }

/** The people on a review page of this edit now (for an editor joining its room). */
export async function reviewersOf(editId: string, now = Date.now()): Promise<ReviewViewer[]> {
  if (!mongoose.Types.ObjectId.isValid(editId)) return [];
  try {
    const rows = await ReviewPresence.find({ editIds: new mongoose.Types.ObjectId(editId), seenAt: { $gt: new Date(now - HERE_MS) } })
      .select('shareId key name signedIn').limit(MAX_LISTED).lean<Row[]>();
    return rows.map((r) => ({ key: hashKey(String(r.shareId), r.key), name: r.name ?? '', signedIn: r.signedIn ?? false }));
  } catch (error) {
    logger.warn('reviewersOf failed', { error: (error as Error).message });
    return [];
  }
}
