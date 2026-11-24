'use client';

import { useCallback, useRef } from 'react';
import { getData } from '@/lib/net/loadError';
import { useApiData } from '@/lib/net/useApiData';
import { API_BASE_URL } from '@/lib/api-config';
import { deleteEdit, duplicateEdit, saveEdit } from '@/lib/edit/api';
import { startExport } from '@/lib/edit/exportsApi';
import { startProblem } from '@/lib/edit/exports';
import { againChoice, editListPath, type EditListPage, type EditListParams, type EditListRow } from '@/lib/edit/library';

/**
 * "All my edits" over REST: the page for a view (GET /api/edits/all, through
 * lib/net/useApiData for loading, failure, Try again and refill on reconnect)
 * and the row actions, each answering with words for the person or ''.
 */

export const PAGE_LIMIT = 24;
/** While something is exporting, look again this often so progress moves and "Exported" appears by itself. */
const RENDER_POLL_MS = 4000;

const pickPage = (b: Record<string, unknown>): EditListPage | undefined =>
  (Array.isArray(b.edits) && typeof b.total === 'number' ? {
    edits: b.edits as EditListRow[], total: b.total, page: Number(b.page) || 1, limit: Number(b.limit) || PAGE_LIMIT,
    hasMore: b.hasMore === true, shows: Array.isArray(b.shows) ? (b.shows as EditListPage['shows']) : [],
  } : undefined);

export function useAllEdits(params: EditListParams) {
  const path = editListPath(params, PAGE_LIMIT);
  const last = useRef<EditListPage | undefined>(undefined);
  const rendering = Boolean(last.current?.edits.some((e) => e.exports.state === 'rendering'));
  const q = useApiData<EditListPage>(`edits:${path}`, () => getData(path, pickPage), { pollMs: rendering ? RENDER_POLL_MS : undefined });
  if (q.data) last.current = q.data;
  // A new search or filter keeps the previous page on screen until the new one arrives, so typing never flashes a skeleton.
  const data = q.data ?? (q.error ? undefined : last.current);
  return { data, q, switching: !q.data && Boolean(last.current) && q.busy };
}

export const downloadHref = (exportId: string): string => `${API_BASE_URL}/api/exports/${encodeURIComponent(exportId)}/download?redirect=1`;

export function useEditActions(reload: () => void) {
  const rename = useCallback(async (row: EditListRow, name: string): Promise<string> => {
    // The rename carries the revision the list came with, so it cannot silently overwrite an editor open elsewhere.
    const r = await saveEdit(row.id, { name, rev: row.rev });
    reload();
    if (r.ok) return '';
    if (r.conflict) return 'This edit changed somewhere else. The list is refreshed; rename it again.';
    return r.unanswered ? 'No connection to Cue. The name was not changed.' : (r.message || 'The name could not be changed.');
  }, [reload]);

  const duplicate = useCallback(async (row: EditListRow): Promise<string> => {
    const made = await duplicateEdit(row.id);
    reload();
    return made ? '' : `“${row.name}” could not be copied. A take can have up to 50 edits.`;
  }, [reload]);

  const remove = useCallback(async (row: EditListRow): Promise<string> => {
    const ok = await deleteEdit(row.id);
    reload();
    return ok ? '' : `“${row.name}” could not be deleted. Try again.`;
  }, [reload]);

  const exportAgain = useCallback(async (row: EditListRow): Promise<string> => {
    if (!row.exports.last) return '';
    const r = await startExport(row.id, againChoice(row.exports.last), row.rev);
    reload();
    if (r.ok) return '';
    if (r.status === 409 && /changed somewhere else/i.test(r.message ?? '')) return 'This edit changed since the list loaded. The list is refreshed; try again.';
    return startProblem(r.status, r.message);
  }, [reload]);

  return { rename, duplicate, remove, exportAgain };
}
