import mongoose from 'mongoose';
import { Export } from '../../models/Project';
import { exportTarget, type Target } from './targets';
import type { CommentLean } from './comments';

/**
 * One review link, every version (tracker collab-link-version-stack; Frame.io's
 * version stack, Vimeo's versions on one review link). A stacked export link
 * (`ShareLink.stack`) shows the newest finished video/audio export of its
 * edit; older ones stay selectable with `?v=<exportId>`. Only exports of the
 * same edit and owner that are ready and not trashed are versions
 * (exportTarget checks each). Comments stay with the version they were
 * written on (`Comment.exportId`); the editor's own comments (no export) show
 * on the newest. Stacking is opt-in when the link is made (off by default):
 * an unstacked link shows its one export and nothing newer (versionAllowed).
 */

export const MAX_VERSIONS = 10;
type Id = mongoose.Types.ObjectId;

export interface VersionView { id: string; name: string; at: string; number: number; latest: boolean }
interface Stackable { kind: 'take' | 'export'; editId?: Id; exportId?: Id; ownerId: Id; stack?: boolean }

/** The link's versions, newest first, each a valid target. */
export async function versionsOf(s: Stackable): Promise<Array<{ target: Target; view: VersionView }>> {
  if (s.kind !== 'export' || !s.stack || !s.editId) return [];
  const rows = await Export.find({ editId: s.editId, status: { $in: ['ready', 'completed'] }, kind: { $in: [null, 'video', 'audio'] } })
    .sort({ createdAt: -1 }).limit(MAX_VERSIONS * 2).select('_id name createdAt').lean<Array<{ _id: Id; name?: string; createdAt: Date }>>();
  const out: Array<{ target: Target; view: VersionView }> = [];
  for (const r of rows) {
    const t = await exportTarget(String(r._id));
    if (!t || t.ownerId !== String(s.ownerId)) continue;
    out.push({ target: t, view: { id: String(r._id), name: r.name || 'Export', at: new Date(r.createdAt).toISOString(), number: 0, latest: out.length === 0 } });
    if (out.length >= MAX_VERSIONS) break;
  }
  out.forEach((v, i) => { v.view.number = out.length - i; });
  return out;
}

/** The version asked for (`v`), else the newest; null when the link has no stack. */
export async function pickVersion(s: Stackable, v: unknown): Promise<{ target: Target; versions: VersionView[]; current: VersionView } | null> {
  const all = await versionsOf(s);
  if (!all.length) return null;
  const hit = (typeof v === 'string' && all.find((x) => x.view.id === v)) || all[0];
  return { target: hit.target, versions: all.map((x) => x.view), current: hit.view };
}

/**
 * An unstacked link may be asked only for the export it was made for: any
 * other `?v=` (a newer export of the same edit, or anything else) is refused.
 */
export function versionAllowed(s: Stackable, v: unknown): boolean {
  if (v === undefined) return true;
  return s.kind === 'export' && Boolean(s.exportId) && typeof v === 'string' && v === String(s.exportId);
}

/**
 * The threads that belong to one version: those written on it, plus (on the
 * newest) those written in the editor; replies follow their thread.
 */
export function commentsOfVersion(rows: CommentLean[], exportId: string, latest: boolean): CommentLean[] {
  const roots = new Set(rows.filter((c) => !c.parentId && (c.exportId ? String(c.exportId) === exportId : latest)).map((c) => String(c._id)));
  return rows.filter((c) => (c.parentId ? roots.has(String(c.parentId)) : roots.has(String(c._id))));
}
