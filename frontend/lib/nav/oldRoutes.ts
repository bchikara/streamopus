/**
 * Where the retired addresses land now. The old show page
 * (/dashboard/projects/<id>) and the old editor (/editor/<recordingId>) are
 * gone; links to them in emails, bookmarks and history keep working by
 * landing on the matching Library page or the editor. Pure, so
 * __checks__/old-routes.check.mjs can test every mapping.
 */

export type SessionTab = 'overview' | 'transcript' | 'files' | 'moments';
export type Query = Record<string, string | string[] | undefined>;

const OBJECT_ID = /^[a-f0-9]{24}$/i;
export const isObjectId = (id: string): boolean => OBJECT_ID.test(id);

/** Old tab names and the Library session tab that holds the same thing now. */
const TAB_ALIASES: Record<string, SessionTab> = {
  overview: 'overview', recording: 'overview', recordings: 'overview', player: 'overview',
  transcript: 'transcript', transcripts: 'transcript',
  translate: 'transcript', translation: 'transcript', translations: 'transcript',
  voice: 'transcript', 'ai-voice': 'transcript', dub: 'transcript', dubbing: 'transcript',
  files: 'files', tracks: 'files', downloads: 'files', download: 'files',
  moments: 'moments', clips: 'moments',
};

const UPLOAD_TABS = new Set(['upload', 'uploads', 'add']);

const first = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] ?? '' : v ?? '').trim();

/** A tab name from a link (old or new) as a session tab, or null when it names none. */
export function sessionTabOf(raw: string | null | undefined): SessionTab | null {
  return raw ? TAB_ALIASES[raw.trim().toLowerCase()] ?? null : null;
}

/** /dashboard/projects/<id>?... -> the show in the Library, the take's page, or the Add recordings sheet. */
export function oldShowTarget(id: string, query: Query = {}): string {
  const rawTab = first(query.tab).toLowerCase();
  const rec = first(query.recording) || first(query.recordingId) || first(query.take);
  if (isObjectId(rec)) {
    const tab = sessionTabOf(rawTab);
    return `/dashboard/library/rec-${rec.toLowerCase()}${tab && tab !== 'overview' ? `?tab=${tab}` : ''}`;
  }
  if (!isObjectId(id)) return '/dashboard/library';
  const add = UPLOAD_TABS.has(rawTab) || first(query.upload) === '1';
  return `/dashboard/library?show=${id.toLowerCase()}${add ? '&add=1' : ''}`;
}

export interface EditRef { id: string; updatedAt: string }

/**
 * /editor/<id>: the old editor took a recording. `edits` are that take's
 * edits (null when the id is not one of the caller's takes, so it may be an
 * edit's id). The newest edit opens; a take with none opens on its Library
 * page, where Edit makes one.
 */
export function oldEditorTarget(id: string, edits: ReadonlyArray<EditRef> | null): string {
  if (!isObjectId(id)) return '/dashboard/library';
  if (edits === null) return `/dashboard/edit/${id}`;
  if (edits.length === 0) return `/dashboard/library/rec-${id}`;
  const newest = [...edits].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  return `/dashboard/edit/${newest.id}`;
}

/** Publish's tabs (components/tape/publish/PublishPage.tsx); Posts is the default. */
export const PUBLISH_TABS = ['posts', 'comments', 'results', 'performance', 'live', 'audience'] as const;
export type PublishTab = (typeof PUBLISH_TABS)[number];
export const publishTabOf = (raw: string | null | undefined): PublishTab => {
  const t = (raw ?? '').trim().toLowerCase();
  return (PUBLISH_TABS as readonly string[]).includes(t) ? (t as PublishTab) : 'posts';
};

/**
 * Posts, Comments and Results moved from Library tabs to their own place,
 * Publish (2026-12-01). /dashboard/library?tab=posts|comments|results lands
 * on the same tab there, keeping the comment it pointed at (`c`, from
 * Engager notifications) and the #publisher anchor; any other Library
 * address returns null (stays). `meetings` stays as the Meeting notes tab.
 */
export function libraryToPublish(query: Query, hash = ''): string | null {
  const tab = first(query.tab).toLowerCase();
  if (!(PUBLISH_TABS as readonly string[]).includes(tab)) return null;
  const c = first(query.c);
  const q = [tab === 'posts' ? '' : `tab=${tab}`, c ? `c=${encodeURIComponent(c)}` : ''].filter(Boolean).join('&');
  return `/dashboard/publish${q ? `?${q}` : ''}${hash.startsWith('#') ? hash : ''}`;
}

/** The old AI-workers page (/dashboard/grow) and Analytics page (/dashboard/analytics). */
export const GROW_TARGET = '/dashboard/publish#publisher';
export const ANALYTICS_TARGET = '/dashboard/publish?tab=results';
