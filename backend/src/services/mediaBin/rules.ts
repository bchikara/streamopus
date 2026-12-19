/**
 * Pure rules of the editor's media bin (folders, names, removing an upload). Checked by
 * __checks__/media-bin-rules.check.ts. The stored side is folders.ts and items.ts.
 */

export const MAX_FOLDERS = 100;
export const MAX_FOLDER_NAME = 80;
export const MAX_ITEM_NAME = 120;
export const DEFAULT_FOLDER_NAME = 'New folder';
/** At most this many edits are named when an upload cannot be removed. */
export const NAMED_EDITS = 3;

/** A name as stored: spaces collapsed, trimmed, cut to `max`; null when nothing is left. */
export function cleanName(raw: unknown, max: number): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
  return name || null;
}

/** "New folder", then "New folder 2", "New folder 3" (Finder's and Premiere's way), for a folder made without a name. */
export function nextFolderName(existing: ReadonlyArray<string>, base = DEFAULT_FOLDER_NAME): string {
  const taken = new Set(existing.map((n) => n.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let k = 2; ; k++) if (!taken.has(`${base} ${k}`.toLowerCase())) return `${base} ${k}`;
}

/** A file someone added (an upload or a picture), as against a take recorded in the studio: only these are renamed or removed from the bin. */
export const isUpload = (r: { prep?: unknown; still?: unknown }): boolean => Boolean(r.prep || r.still);

/** Which folder each item is in: the first folder that lists it, for items that still exist. */
export function placement(folders: ReadonlyArray<{ id: string; items: ReadonlyArray<string> }>, existing: ReadonlySet<string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of folders) for (const id of f.items) if (existing.has(id) && !out.has(id)) out.set(id, f.id);
  return out;
}

/** Why an upload cannot be removed, naming the edits that use it ("Interview cut" and 2 more). */
export function usedMessage(item: string, edits: ReadonlyArray<{ name: string }>): string {
  const names = edits.slice(0, NAMED_EDITS).map((e) => `"${e.name}"`);
  const more = edits.length - names.length;
  const list = more > 0 ? `${names.join(', ')} and ${more} more` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
  const which = edits.length === 1 ? 'the edit' : `${edits.length} edits:`;
  return `${item} is used in ${which} ${list}. Take it out of ${edits.length === 1 ? 'that edit' : 'those edits'} first, then remove it.`;
}
