import mongoose from 'mongoose';
import { Export } from '../../models/Project';
import { ShareLink } from '../../models/ShareLink';
import { exportTarget, type Target } from './targets';
import { downloadAllowed } from '../approvals/gates';
import type { CommentLean } from './comments';

/**
 * One review link, several versions (tracker collab-link-version-stack;
 * Frame.io's version stack, Vimeo's versions on one review link). Which
 * exports are versions:
 * - stacked (`ShareLink.stack`, opt-in when the link is made, off by default;
 *   review-preview links never stack): every finished export of the edit, the
 *   newest plays, `?v=` picks another; an unknown `?v=` falls back to the newest;
 * - unstacked: only the link's own export and the ones the owner attached
 *   (`versionIds`, "Add to this link", addVersion). Any other `?v=` is a 404
 *   (versionAllowed, security review 2026-12-21); a newer export never
 *   appears by itself;
 * - in both, every version must pass the workspace's Require approval rule
 *   (services/approvals/gates.ts downloadAllowed, as a reviewer with no role),
 *   so an unapproved cut is neither listed nor played nor downloaded through
 *   the link (the media route applies the same rule; security review 2026-12-20).
 * Only exports of the same edit and owner that are ready and not trashed
 * count (exportTarget checks each). Comments stay with the version they were
 * written on (`Comment.exportId`); the editor's own comments show on the newest.
 */

export const MAX_VERSIONS = 10;
type Id = mongoose.Types.ObjectId;

export interface VersionView { id: string; name: string; at: string; number: number; latest: boolean }
interface Stackable { kind: 'take' | 'export'; editId?: Id; exportId?: Id; ownerId: Id; stack?: boolean; versionIds?: Id[] }

/** The unstacked link's own export plus the attached ones, as strings. */
const attachedIds = (s: Stackable): string[] => [...new Set([String(s.exportId), ...(s.versionIds ?? []).map(String)])];

/** The link's versions, newest first, each a valid target. */
export async function versionsOf(s: Stackable): Promise<Array<{ target: Target; view: VersionView }>> {
  if (s.kind !== 'export' || !s.editId) return [];
  if (!s.stack && !(s.versionIds ?? []).length) return [];
  const only = s.stack ? {} : { _id: { $in: attachedIds(s).map((id) => new mongoose.Types.ObjectId(id)) } };
  const rows = await Export.find({ editId: s.editId, ...only, status: { $in: ['ready', 'completed'] }, kind: { $in: [null, 'video', 'audio'] } })
    .sort({ createdAt: -1 }).limit(MAX_VERSIONS * 2).select('_id name createdAt').lean<Array<{ _id: Id; name?: string; createdAt: Date }>>();
  const out: Array<{ target: Target; view: VersionView }> = [];
  for (const r of rows) {
    const t = await exportTarget(String(r._id));
    if (!t || t.ownerId !== String(s.ownerId)) continue;
    // Require approval: a version plays here only once approved (the media route refuses the same).
    if (!(await downloadAllowed('', { _id: r._id, projectId: t.projectId })).ok) continue;
    out.push({ target: t, view: { id: String(r._id), name: r.name || 'Export', at: new Date(r.createdAt).toISOString(), number: 0, latest: out.length === 0 } });
    if (out.length >= MAX_VERSIONS) break;
  }
  out.forEach((v, i) => { v.view.number = out.length - i; });
  return out;
}

/** The version asked for (`v`), else the newest; null when the link has no versions. */
export async function pickVersion(s: Stackable, v: unknown): Promise<{ target: Target; versions: VersionView[]; current: VersionView } | null> {
  const all = await versionsOf(s);
  if (!all.length) return null;
  const hit = (typeof v === 'string' && all.find((x) => x.view.id === v)) || all[0];
  return { target: hit.target, versions: all.map((x) => x.view), current: hit.view };
}

/**
 * May this `?v=` be asked of the link? A stacked link takes any (an unknown
 * one falls back to the newest). An unstacked link only its own export or one
 * the owner attached: anything else (a newer export of the same edit that was
 * never shared, or junk) is refused.
 */
export function versionAllowed(s: Stackable, v: unknown): boolean {
  if (v === undefined) return true;
  if (s.stack) return true;
  return s.kind === 'export' && Boolean(s.exportId) && typeof v === 'string' && attachedIds(s).includes(v);
}

/**
 * The threads that belong to one version: those written on it, plus (on the
 * newest) those written in the editor; replies follow their thread.
 */
export function commentsOfVersion(rows: CommentLean[], exportId: string, latest: boolean): CommentLean[] {
  const roots = new Set(rows.filter((c) => !c.parentId && (c.exportId ? String(c.exportId) === exportId : latest)).map((c) => String(c._id)));
  return rows.filter((c) => (c.parentId ? roots.has(String(c.parentId)) : roots.has(String(c._id))));
}

/**
 * "Add to this link": attach a finished export of the same edit (and owner)
 * to an unstacked export link, at most MAX_VERSIONS in all. Who may ask is
 * the caller's check (shareController.postShareVersion). Null, or why not.
 */
export async function addVersion(s: Stackable & { _id: Id }, exportId: unknown): Promise<{ error: string; status: 400 | 404 | 409 } | null> {
  if (s.kind !== 'export' || !s.editId) return { error: 'Only a link to an export of an edit can show more versions', status: 400 };
  if (s.stack) return { error: 'This link already shows every new version', status: 400 };
  if (typeof exportId !== 'string' || !mongoose.Types.ObjectId.isValid(exportId)) return { error: 'Pick an export', status: 400 };
  const t = await exportTarget(exportId);
  if (!t || t.ownerId !== String(s.ownerId) || String(t.editId) !== String(s.editId)) return { error: 'Only a finished export of this edit can be added', status: 404 };
  const ids = attachedIds(s);
  if (!ids.includes(exportId) && ids.length >= MAX_VERSIONS) return { error: `A link shows at most ${MAX_VERSIONS} versions`, status: 409 };
  // Conditional on the stored state: a link turned to stacked or revoked meanwhile is left alone.
  await ShareLink.updateOne({ _id: s._id, stack: { $ne: true }, revokedAt: { $exists: false } }, { $addToSet: { versionIds: new mongoose.Types.ObjectId(exportId) } });
  return null;
}
