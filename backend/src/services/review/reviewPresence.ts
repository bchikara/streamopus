import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Edit, Project } from '../../models/Project';
import { ReviewPresence } from '../../models/ReviewPresence';
import { NOT_TRASHED } from '../../utils/trashRules';
import { cleanReviewerName } from '../../utils/reviewToken';
import { logger } from '../../utils/logger';
import { admitAnon, HERE_MS } from './reviewAdmission';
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

export { HERE_MS } from './reviewAdmission';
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

/**
 * Stores a heartbeat: answers whether it is stored and the keys of anonymous
 * rows it pushed out. A known key is refreshed (and counts one more beat); a
 * signed-in viewer is always stored, bounded only by real accounts; a new
 * anonymous key goes through reviewAdmission.ts (per-network and per-link
 * caps, a rate limit, never pushing out an established viewer of another
 * network).
 */
async function storeBeat(shareId: mongoose.Types.ObjectId, who: { raw: string; viewer: ReviewViewer }, editIds: mongoose.Types.ObjectId[], ip: string): Promise<{ stored: boolean; evicted: string[] }> {
  const set = { name: who.viewer.name, signedIn: who.viewer.signedIn, editIds, seenAt: new Date() };
  const known = await ReviewPresence.updateOne({ shareId, key: who.raw }, { $set: set, $inc: { beats: 1 } });
  if (known.matchedCount > 0) return { stored: true, evicted: [] };
  if (!who.viewer.signedIn) return admitAnon(shareId, who.raw, ip, set);
  await ReviewPresence.updateOne({ shareId, key: who.raw }, { $set: set, $setOnInsert: { beats: 1 } }, { upsert: true });
  return { stored: true, evicted: [] };
}

async function tellGone(keys: string[], editIds: mongoose.Types.ObjectId[], o: Opened, shareId: string): Promise<void> {
  try {
    for (const raw of keys) await tell(editIds, o.target.projectId, { key: hashKey(shareId, raw), name: '', signedIn: false }, true);
  } catch (error) { logger.warn('review presence notice failed', { error: (error as Error).message }); }
}

/** A heartbeat (or `gone`) from a review page, from address `ip` (only a per-link hash of its network is kept). */
export async function markReviewer(o: Opened, body: unknown, ip = ''): Promise<void> {
  const who = viewerOf(o, body);
  if (!who) return;
  const gone = (body as { gone?: unknown } | null)?.gone === true;
  const editIds = await editsOf(o);
  const shareId = String(o.share._id);
  let stored = true;
  if (gone) await ReviewPresence.deleteOne({ shareId: o.share._id, key: who.raw });
  else {
    const r = await storeBeat(o.share._id, who, editIds, ip);
    stored = r.stored;
    await tellGone(r.evicted, editIds, o, shareId);
  }
  // Turned away: editors hear nothing of this visitor.
  if (!stored) return;
  try {
    await tell(editIds, o.target.projectId, who.viewer, gone);
  } catch (error) { logger.warn('review presence notice failed', { error: (error as Error).message }); }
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
