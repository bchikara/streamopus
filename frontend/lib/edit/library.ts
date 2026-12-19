/**
 * "All my edits" in the Library: the shapes GET /api/edits/all sends (backend
 * controllers/editLibraryController.ts, services/editLibrary.ts) and the pure
 * rules for showing them: the request for a view, the view kept in the page
 * address, each row's export status in plain words, and how to make the last
 * export again. No network here (components/tape/library/editsData.ts).
 * Checked by lib/edit/__checks__/edit-library.check.mjs.
 */

import { choiceOf, type ExportChoice, type ExportKind } from './exports';

export const SORTS = ['recent', 'name', 'length'] as const;
export const HAS = ['all', 'exported', 'outdated', 'none'] as const;
export type EditSort = (typeof SORTS)[number];
export type EditHas = (typeof HAS)[number];

export const SORT_LABELS: Record<EditSort, string> = { recent: 'Last edited', name: 'Name', length: 'Length' };
export const HAS_LABELS: Record<EditHas, string> = { all: 'All', exported: 'Exported', outdated: 'Out of date', none: 'Not exported' };

export interface EditListParams { q: string; show: string | null; has: EditHas; sort: EditSort; page: number }
export const DEFAULT_PARAMS: EditListParams = { q: '', show: null, has: 'all', sort: 'recent', page: 1 };

export interface LastExport {
  id: string; kind: ExportKind; format: string; resolution?: string; outdated: boolean; readyAt: string;
  fps?: number; range?: { from: number; to: number }; at?: number; gifWidth?: number; preset?: string; chapters?: boolean;
}
export interface ExportSummary {
  state: 'none' | 'ready' | 'outdated' | 'rendering';
  ready: number;
  last?: LastExport;
  rendering?: { count: number; progress: number; etaSec?: number };
}
export interface EditListRow {
  id: string; name: string; rev: number; duration: number; updatedAt: string; createdAt: string;
  show: { id: string; name: string };
  /** `key` opens the take's page in the Library. */
  take: { id: string; name: string; key: string; thumbnail: boolean; poster?: string | null; audioOnly: boolean };
  exports: ExportSummary;
}
export interface EditListPage { edits: EditListRow[]; total: number; page: number; limit: number; hasMore: boolean; shows: Array<{ id: string; name: string; edits: number }> }

const oneOf = <T extends string>(v: string | null, options: readonly T[], fallback: T): T => (options.includes(v as T) ? (v as T) : fallback);

/** The request for a view. Defaults are left out, so the same view is always the same address (and the same cache key). */
export function editListPath(p: EditListParams, limit?: number): string {
  const s = new URLSearchParams();
  const q = p.q.trim();
  if (q) s.set('q', q);
  if (p.show) s.set('show', p.show);
  if (p.has !== 'all') s.set('has', p.has);
  if (p.sort !== 'recent') s.set('sort', p.sort);
  if (p.page > 1) s.set('page', String(p.page));
  if (limit) s.set('limit', String(limit));
  const qs = s.toString();
  return `/api/edits/all${qs ? `?${qs}` : ''}`;
}

/** The view kept in the page address (?tab=edits&q=..&show=..&has=..&sort=..&page=..), so Back and a shared link land on it. */
export function paramsFromSearch(sp: { get: (k: string) => string | null }): EditListParams {
  const page = Number(sp.get('page'));
  return {
    q: (sp.get('q') ?? '').slice(0, 80),
    show: sp.get('show') || null,
    has: oneOf(sp.get('has'), HAS, 'all'),
    sort: oneOf(sp.get('sort'), SORTS, 'recent'),
    page: Number.isInteger(page) && page > 1 ? Math.min(page, 500) : 1,
  };
}

/** Writes the view into the address, keeping anything else there (the tab). */
export function searchWith(current: string, p: EditListParams): string {
  const s = new URLSearchParams(current);
  const put = (k: string, v: string | null) => { if (v) s.set(k, v); else s.delete(k); };
  put('q', p.q.trim() || null);
  put('show', p.show);
  put('has', p.has === 'all' ? null : p.has);
  put('sort', p.sort === 'recent' ? null : p.sort);
  put('page', p.page > 1 ? String(p.page) : null);
  return s.toString();
}

/** Any filter set (then an empty list means "nothing matches", not "no edits yet"). */
export const isFiltered = (p: EditListParams): boolean => Boolean(p.q.trim() || p.show || p.has !== 'all');

export const percent = (progress: number): number => Math.min(100, Math.max(0, Math.round(progress * 100)));

const KIND_WORD: Record<ExportKind, string> = { video: 'Video', audio: 'Audio', tracks: 'Separate tracks', still: 'Still', gif: 'GIF', timeline: 'Timeline' };

/** What was exported last, in a few words: "Video 1080p", "Audio MP3". */
export function exportName(last: Pick<LastExport, 'kind' | 'format' | 'resolution'>): string {
  const word = KIND_WORD[last.kind] ?? 'Export';
  if (last.kind === 'video' || last.kind === 'still') return `${word}${last.resolution ? ` ${last.resolution === '4k' ? '4K' : last.resolution}` : ''}`;
  if (last.kind === 'audio') return `${word} ${last.format.toUpperCase()}`;
  return word;
}

export type StatusTone = 'ready' | 'outdated' | 'rendering' | 'none';
/**
 * The row's export status, said once (Riverside users could not tell which
 * export was current): ready, made from an earlier version, still exporting,
 * or not exported. `detail` names the last export.
 */
export function exportStatus(s: ExportSummary): { tone: StatusTone; label: string; detail?: string } {
  const detail = s.last ? `${exportName(s.last)}${s.ready > 1 ? ` · ${s.ready} exports` : ''}` : undefined;
  if (s.state === 'rendering' && s.rendering) {
    const more = s.rendering.count > 1 ? ` (${s.rendering.count})` : '';
    return { tone: 'rendering', label: `Exporting ${percent(s.rendering.progress)}%${more}`, ...(detail ? { detail } : {}) };
  }
  if (s.state === 'outdated') return { tone: 'outdated', label: 'Export out of date', detail: `${detail ?? 'Last export'} was made from an earlier version` };
  if (s.state === 'ready') return { tone: 'ready', label: 'Exported', ...(detail ? { detail } : {}) };
  return { tone: 'none', label: 'Not exported' };
}

/** How the last export downloads: one file straight away; separate tracks (one file per person) from the editor's export sheet. */
export function downloadKind(s: ExportSummary): 'file' | 'editor' | null {
  if (!s.last) return null;
  return s.last.kind === 'tracks' ? 'editor' : 'file';
}

/** The choice that makes the last export again, with the same settings. */
export function againChoice(last: LastExport): ExportChoice {
  const { chapters, ...rest } = last;
  return { ...choiceOf(rest), ...(chapters ? { chapters: true } : {}) };
}

/** "1-24 of 80". */
export function rangeText(page: Pick<EditListPage, 'page' | 'limit' | 'total'>, shown: number): string {
  if (page.total === 0 || shown === 0) return `0 of ${page.total}`;
  const from = (page.page - 1) * page.limit + 1;
  return `${from}-${from + shown - 1} of ${page.total}`;
}

/** "Edited just now", "Edited 5 min ago", "Edited 3 h ago", "Edited yesterday", "Edited 12 Nov". */
export function editedAgo(iso: string, now: number): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const min = Math.floor((now - t) / 60_000);
  if (min < 1) return 'Edited just now';
  if (min < 60) return `Edited ${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `Edited ${h} h ago`;
  if (h < 48) return 'Edited yesterday';
  const d = new Date(t);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return `Edited ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })}`;
}
