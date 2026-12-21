/**
 * Words for the Trash and the content download (components/tape/library/TrashView.tsx,
 * components/tape/settings/DownloadContent.tsx). Pure: pinned by
 * lib/trash/__checks__/trash-view.check.mjs.
 */

/** "Deletes today", "Deletes tomorrow", "Deletes in 12 days". */
export function deletesIn(daysLeft: number): string {
  if (daysLeft <= 0) return 'Deletes today';
  if (daysLeft === 1) return 'Deletes tomorrow';
  return `Deletes in ${daysLeft} days`;
}

/** 950 KB, 12 MB, 1.4 GB; nothing for 0. */
export function sizeOf(bytes: number): string {
  if (!bytes) return '';
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.max(1, Math.round(bytes / 1e6))} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

const KIND: Record<string, string> = { take: 'Take', edit: 'Edit', episode: 'Podcast episode', show: 'Show', session: 'Session', post: 'Post', meeting: 'Meeting', memory: 'Memory item' };
export const kindLabel = (kind: string): string => KIND[kind] ?? 'Item';

/** How the place reads after the kind: "Take in Weekly", "Post to YouTube, Acme", "Memory item from Weekly sync"; a show, session or meeting needs none. */
const PLACE: Record<string, string> = { take: 'in', edit: 'in', episode: 'in', post: 'to', memory: 'from' };
const placed = (kind: string, where: string): string => (PLACE[kind] && where ? `${kindLabel(kind)} ${PLACE[kind]} ${where}` : kindLabel(kind));

/** The line under a trashed item: what it is, where it was, who deleted it and when it goes. */
export function trashLine(i: { kind: string; where: string; deletedBy: string | null; daysLeft: number; withEdits: number; sizeBytes: number }): string {
  const parts = [
    placed(i.kind, i.where),
    i.withEdits ? `with ${i.withEdits} edit${i.withEdits === 1 ? '' : 's'}` : '',
    i.deletedBy ? `deleted by ${i.deletedBy}` : '',
    sizeOf(i.sizeBytes),
    deletesIn(i.daysLeft),
  ];
  return parts.filter(Boolean).join(' · ');
}

/** The download's state in one line for Settings. */
export function exportLine(e: { status: string; progress: { done: number; total: number } | null; totals: { files: number; bytes: number } | null; expiresAt: string | null; error: string | null }, now = Date.now()): string {
  if (e.status === 'queued') return 'Waiting to start. We will email you when it is ready.';
  if (e.status === 'building') return e.progress ? `Preparing: ${e.progress.done} of ${e.progress.total} files. We will email you when it is ready.` : 'Preparing. We will email you when it is ready.';
  if (e.status === 'failed') return e.error || 'The download could not be made. Try again.';
  if (e.status === 'expired') return 'This download has expired. Ask for a new one.';
  const days = e.expiresAt ? Math.max(0, Math.ceil((new Date(e.expiresAt).getTime() - now) / 86_400_000)) : 0;
  const files = e.totals ? `${e.totals.files} file${e.totals.files === 1 ? '' : 's'}, ${sizeOf(e.totals.bytes) || '0 KB'}` : '';
  return [files, days ? `Downloads work for ${days} more day${days === 1 ? '' : 's'}.` : 'Downloads stop today.'].filter(Boolean).join('. ');
}
