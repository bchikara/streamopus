/**
 * What the media bin shows: its folders, sorting and search (components/tape/edit/sources/MediaPanel.tsx).
 * Pure; checked by lib/edit/__checks__/media-bin.check.mjs. The server keeps the folders (backend
 * services/mediaBin/), the same rule decides which folder an item is in on both sides.
 *
 * Patterns: Premiere's bins and Descript's project folders (folders only group; deleting one moves its media
 * back to the top, nothing is deleted); Finder's sort menu (newest, oldest, name, length); a search looks through
 * every folder at once and says where each hit lives, as Premiere's project search does.
 */

import type { BinFolder, BinItem } from './api';

export type BinSort = 'newest' | 'oldest' | 'name' | 'length';
export const SORTS: Array<{ id: BinSort; label: string }> = [
  { id: 'newest', label: 'Newest' }, { id: 'oldest', label: 'Oldest' }, { id: 'name', label: 'Name' }, { id: 'length', label: 'Length' },
];
export const MAX_FOLDER_NAME = 80;
export const MAX_ITEM_NAME = 120;

const time = (i: BinItem) => Date.parse(i.createdAt) || 0;
const byName = (a: BinItem, b: BinItem) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

/** The items in the chosen order (ties by name); pictures have no length and come last when sorting by length. */
export function sortItems(items: ReadonlyArray<BinItem>, sort: BinSort): BinItem[] {
  const out = [...items];
  if (sort === 'name') return out.sort(byName);
  if (sort === 'length') return out.sort((a, b) => (b.duration || 0) - (a.duration || 0) || byName(a, b));
  return out.sort((a, b) => (sort === 'newest' ? time(b) - time(a) : time(a) - time(b)) || byName(a, b));
}

/** Which folder each item is in: the first folder listing it (the server's rule). */
export function folderOf(folders: ReadonlyArray<BinFolder>): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of folders) for (const id of f.items) if (!out.has(id)) out.set(id, f.id);
  return out;
}

export interface BinView {
  /** Folder rows (at the top level only, not while searching), with how many items each holds. */
  folders: Array<{ folder: BinFolder; count: number }>;
  items: BinItem[];
  /** While searching: the folder each hit is in, by item id. */
  where: Map<string, string>;
}

/**
 * What the panel lists: while searching, every match in every folder; inside a folder, its items; at the top,
 * the folders then the items in no folder.
 */
export function binView(items: ReadonlyArray<BinItem>, folders: ReadonlyArray<BinFolder>, open: string | null, query: string, sort: BinSort): BinView {
  const placed = folderOf(folders);
  const q = query.trim().toLowerCase();
  if (q) {
    const hits = sortItems(items.filter((i) => i.name.toLowerCase().includes(q)), sort);
    const names = new Map(folders.map((f) => [f.id, f.name]));
    const where = new Map(hits.flatMap((i) => { const f = placed.get(i.id); return f && names.has(f) ? [[i.id, names.get(f) as string] as [string, string]] : []; }));
    return { folders: [], items: hits, where };
  }
  if (open && folders.some((f) => f.id === open)) return { folders: [], items: sortItems(items.filter((i) => placed.get(i.id) === open), sort), where: new Map() };
  const present = new Set(items.map((i) => i.id));
  return {
    folders: [...folders].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })).map((folder) => ({ folder, count: folder.items.filter((id) => present.has(id) && placed.get(id) === folder.id).length })),
    items: sortItems(items.filter((i) => !placed.has(i.id)), sort),
    where: new Map(),
  };
}

/** The folders after moving an item (null: to the top level), as the server will store it: in one folder at most. */
export function withMove(folders: ReadonlyArray<BinFolder>, itemId: string, to: string | null): BinFolder[] {
  return folders.map((f) => {
    const rest = f.items.filter((id) => id !== itemId);
    return f.id === to ? { ...f, items: [...rest, itemId] } : rest.length === f.items.length ? f : { ...f, items: rest };
  });
}

/** A name as the server stores it: spaces collapsed, trimmed, cut to `max`; '' when nothing is left. */
export const cleanName = (raw: string, max: number): string => raw.replace(/\s+/g, ' ').trim().slice(0, max).trim();

/** "3 items", "1 item", "Empty". */
export const countText = (n: number): string => (n === 0 ? 'Empty' : `${n} ${n === 1 ? 'item' : 'items'}`);
