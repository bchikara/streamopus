/**
 * The asset library's list rules, shared by the Library's Assets view and every "From your library" picker:
 * search (name, tag, type), filters (type, used or unused), sort, and what a folder shows. Pure; checked by
 * __checks__/asset-library.check.mjs. Shapes mirror backend services/assets/registry.ts.
 */

export type AssetKind = 'image' | 'video' | 'sound';

export interface Asset {
  id: string; name: string; kind: AssetKind; src: string; preview: string; sceneSrc: string | null;
  mime: string; sizeBytes: number; folderId: string | null; tags: string[]; source: string; createdAt: string; usedIn: number;
}

export interface AssetFolder { id: string; name: string; parentId: string | null }
export interface AssetStorage { libraryBytes: number; accountBytes: number; limitBytes: number; plan: string }
export interface Usage { place: 'setup' | 'template' | 'brand' | 'edit' | 'edit-template' | 'clip'; id: string; name: string; href: string | null }

export type KindFilter = 'all' | AssetKind;
export type UseFilter = 'all' | 'used' | 'unused';
export type AssetSort = 'newest' | 'oldest' | 'name' | 'size' | 'most-used';

export const SORTS: Array<{ id: AssetSort; label: string }> = [
  { id: 'newest', label: 'Newest' }, { id: 'oldest', label: 'Oldest' }, { id: 'name', label: 'Name' },
  { id: 'size', label: 'Largest' }, { id: 'most-used', label: 'Most used' },
];
export const KIND_LABEL: Record<AssetKind, string> = { image: 'Image', video: 'Video', sound: 'Sound' };
export const PLACE_LABEL: Record<Usage['place'], string> = { setup: 'Setup', template: 'Scene template', brand: 'Brand kit', edit: 'Edit', 'edit-template': 'Edit template', clip: 'Clip' };

export interface AssetQuery { text: string; kind: KindFilter; use: UseFilter; sort: AssetSort; folderId: string | null }
export const DEFAULT_QUERY: AssetQuery = { text: '', kind: 'all', use: 'all', sort: 'newest', folderId: null };

/** Words a type answers to in search ("logo" is not one: it is a tag or a name). */
const KIND_WORDS: Record<AssetKind, string[]> = {
  image: ['image', 'images', 'picture', 'pictures', 'photo', 'png', 'jpg', 'gif', 'svg', 'webp'],
  video: ['video', 'videos', 'clip', 'mp4', 'webm'],
  sound: ['sound', 'sounds', 'audio', 'music', 'mp3', 'wav', 'm4a'],
};

/** Every word of the search must be in the name, a tag, or the type's words ("#intro" looks at tags only). */
export function matchesText(a: Asset, text: string): boolean {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const name = a.name.toLowerCase();
  const tags = a.tags.map((t) => t.toLowerCase());
  return words.every((w) => {
    if (w.startsWith('#')) return tags.some((t) => t.startsWith(w.slice(1)));
    return name.includes(w) || tags.some((t) => t.includes(w)) || KIND_WORDS[a.kind].includes(w);
  });
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function sortAssets(list: Asset[], sort: AssetSort): Asset[] {
  const out = [...list];
  const time = (a: Asset) => Date.parse(a.createdAt) || 0;
  switch (sort) {
    case 'newest': return out.sort((a, b) => time(b) - time(a));
    case 'oldest': return out.sort((a, b) => time(a) - time(b));
    case 'name': return out.sort((a, b) => collator.compare(a.name, b.name));
    case 'size': return out.sort((a, b) => b.sizeBytes - a.sizeBytes || time(b) - time(a));
    case 'most-used': return out.sort((a, b) => b.usedIn - a.usedIn || time(b) - time(a));
  }
}

/** The folder and its subfolders (a top-level folder shows what is in its subfolders too). */
export function folderScope(folderId: string, folders: AssetFolder[]): Set<string> {
  return new Set([folderId, ...folders.filter((f) => f.parentId === folderId).map((f) => f.id)]);
}

/**
 * What the view lists. A search looks across the whole library (Finder and Drive search everywhere, not
 * just the open folder); otherwise the open folder, or everything at the top.
 */
export function filterAssets(list: Asset[], q: AssetQuery, folders: AssetFolder[] = []): Asset[] {
  const scope = q.folderId && !q.text.trim() ? folderScope(q.folderId, folders) : null;
  return sortAssets(list.filter((a) =>
    (q.kind === 'all' || a.kind === q.kind)
    && (q.use === 'all' || (q.use === 'used' ? a.usedIn > 0 : a.usedIn === 0))
    && (!scope || (a.folderId !== null && scope.has(a.folderId)))
    && matchesText(a, q.text)), q.sort);
}

/** Folders shown at a level: top-level ones, or the subfolders of the open one. */
export const foldersAt = (folders: AssetFolder[], parentId: string | null): AssetFolder[] =>
  folders.filter((f) => f.parentId === parentId).sort((a, b) => collator.compare(a.name, b.name));

/** Folders a file can be moved into, as labels ("Brand / Logos"). */
export function moveTargets(folders: AssetFolder[]): Array<{ id: string; label: string }> {
  const out: Array<{ id: string; label: string }> = [];
  for (const top of foldersAt(folders, null)) {
    out.push({ id: top.id, label: top.name });
    for (const sub of foldersAt(folders, top.id)) out.push({ id: sub.id, label: `${top.name} / ${sub.name}` });
  }
  return out;
}

/** All tags in use, most common first. */
export function allTags(list: Asset[]): string[] {
  const n = new Map<string, number>();
  for (const a of list) for (const t of a.tags) n.set(t, (n.get(t) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1] || collator.compare(a[0], b[0])).map(([t]) => t);
}

/** "Tag one, tag two" typed in a box, as the server will keep them. */
export const parseTags = (text: string): string[] =>
  [...new Set(text.split(',').map((t) => t.replace(/#/g, '').trim().toLowerCase()).filter(Boolean))].slice(0, 12);

export function formatBytes(n: number): string {
  if (!(n > 0)) return '0 MB';
  if (n < 1e6) return `${Math.max(1, Math.round(n / 1e3))} KB`;
  if (n < 1e9) return `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`;
  return `${(n / 1e9).toFixed(1)} GB`;
}

/** The calm storage line: library size, and the account total against the plan. */
export function storageText(s: AssetStorage): string {
  const share = s.limitBytes > 0 ? Math.round((s.accountBytes / s.limitBytes) * 100) : 0;
  return `Library ${formatBytes(s.libraryBytes)}. Everything you store: ${formatBytes(s.accountBytes)} of ${formatBytes(s.limitBytes)} on ${s.plan} (${share}%).`;
}

/** Which assets a picker offers for what it asked for. */
export const pickable = (list: Asset[], want: AssetKind | 'any'): Asset[] => (want === 'any' ? list : list.filter((a) => a.kind === want));
