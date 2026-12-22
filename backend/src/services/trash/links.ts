import mongoose from 'mongoose';
import { Edit, Project, Recording } from '../../models/Project';
import { ShareLink } from '../../models/ShareLink';
import { IN_TRASH } from '../../utils/trashRules';
import { TAKEN_DOWN } from '../../models/takedown';

import { closeLinksWhere } from '../review/commentPush';
/**
 * What the Trash does to things that point at a trashed item from outside
 * (security review 2026-12-06): before the Trash, deleting a take or edit
 * purged its review links at once, so a shared link died with the delete.
 * Now the item waits 30 days, so its links are suspended (`suspendedAt`,
 * services/review/shares.ts shareByToken answers 410) and come back on
 * restore; delete forever still deletes them (purgeReviewOf). As a second
 * gate, every public resolver (services/review/targets.ts, the webinar
 * replay) asks `trashedAny` and shows nothing for an item in the Trash.
 */

type Id = mongoose.Types.ObjectId;
const asId = (v: unknown): Id | null => (v && mongoose.Types.ObjectId.isValid(String(v)) ? new mongoose.Types.ObjectId(String(v)) : null);

/**
 * True when the take, or the edit (when given), is in the Trash or was taken
 * down by staff (models/takedown.ts): either way nobody outside sees it.
 */
export async function trashedAny(recordingId: unknown, editId?: unknown): Promise<boolean> {
  const rid = asId(recordingId);
  const eid = asId(editId);
  const hidden = { $or: [IN_TRASH, TAKEN_DOWN] };
  const [take, edit] = await Promise.all([
    rid ? Recording.exists({ _id: rid, ...hidden }) : null,
    eid ? Edit.exists({ _id: eid, ...hidden }) : null,
  ]);
  if (take || edit) return true;
  // A show in the Trash hides everything in it (agent-soft-delete).
  const show = rid ? (await Recording.findById(rid).select('projectId').lean<{ projectId?: Id } | null>())?.projectId : null;
  return Boolean(show && await Project.exists({ _id: show, ...IN_TRASH }));
}

/** A show going to the Trash: its review links stop now, stamped with the show's own delete time. */
export async function suspendShowLinks(projectId: Id, now: Date): Promise<void> {
  await ShareLink.updateMany({ projectId, suspendedAt: { $exists: false } }, { $set: { suspendedAt: now } });
  await closeLinksWhere({ projectId });
}

/** Restoring a show: only the links its delete stopped come back (a take or edit trashed on its own stays stopped). */
export async function resumeShowLinks(projectId: Id, deletedAt: Date): Promise<void> {
  await ShareLink.updateMany({ projectId, suspendedAt: deletedAt }, { $unset: { suspendedAt: '' } });
}

/** Suspends the review links of a take (and its exports), or of one edit's exports. */
export async function suspendLinks(of: { recordingId: Id } | { editId: Id }, now = new Date()): Promise<void> {
  await ShareLink.updateMany({ ...of, suspendedAt: { $exists: false } }, { $set: { suspendedAt: now } });
  await closeLinksWhere(of);
}

/** Lifts the suspension of a restored take's links, except those of edits still in the Trash. */
export async function resumeTakeLinks(recordingId: Id): Promise<void> {
  const stillTrashed = await Edit.find({ recordingId, ...IN_TRASH }).distinct('_id') as Id[];
  await ShareLink.updateMany(
    { recordingId, suspendedAt: { $exists: true }, $or: [{ editId: { $exists: false } }, { editId: { $nin: stillTrashed } }] },
    { $unset: { suspendedAt: '' } },
  );
}

/** Lifts the suspension of a restored edit's links (its take is restored first). */
export async function resumeEditLinks(editId: Id): Promise<void> {
  await ShareLink.updateMany({ editId, suspendedAt: { $exists: true } }, { $unset: { suspendedAt: '' } });
}
