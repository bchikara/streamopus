/**
 * Pure rules of the asset library: names and tags, which folder may hold what (one level of nesting), what a
 * deleted folder leaves behind, and the in-use guard on delete. Checked by __checks__/asset-rules.check.ts.
 */

export const MAX_ASSET_NAME = 120;
export const MAX_FOLDER_NAME = 80;
export const MAX_TAGS = 12;
export const MAX_TAG = 32;

/** Spaces collapsed, control characters dropped, cut to `max`; null when nothing is left. */
export function cleanName(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
  return s || null;
}

/** A file's display name from its upload name: the extension dropped. */
export const nameFromFile = (original: unknown, fallback: string): string =>
  cleanName(typeof original === 'string' ? original.replace(/\.[a-z0-9]{2,5}$/i, '') : '', MAX_ASSET_NAME) ?? fallback;

/** Lowercase, deduplicated, at most MAX_TAGS of at most MAX_TAG characters; '#' and commas dropped. */
export function cleanTags(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const raw of v) {
    const t = cleanName(typeof raw === 'string' ? raw.replace(/[#,]/g, ' ').toLowerCase() : null, MAX_TAG);
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

export interface FolderLite { id: string; parentId: string | null }

/**
 * Whether `folderId` may sit under `parentId` (null: the top level). Folders nest one level: a subfolder's
 * parent must be a top-level folder, and a folder holding subfolders stays at the top. Null when allowed,
 * else why not in plain words.
 */
export function folderParentProblem(folderId: string | null, parentId: string | null, folders: FolderLite[]): string | null {
  if (parentId === null) return null;
  const parent = folders.find((f) => f.id === parentId);
  if (!parent) return 'That folder is not there any more.';
  if (folderId !== null && parentId === folderId) return 'A folder cannot go inside itself.';
  if (parent.parentId !== null) return 'Folders go one level deep. Pick a top-level folder.';
  if (folderId !== null && folders.some((f) => f.parentId === folderId)) return 'This folder has folders inside it, so it stays at the top level.';
  return null;
}

/** Whether an asset may be moved into `folderId` (null: out of every folder). */
export function assetFolderProblem(folderId: string | null, folders: FolderLite[]): string | null {
  if (folderId === null) return null;
  return folders.some((f) => f.id === folderId) ? null : 'That folder is not there any more.';
}

/**
 * Deleting a folder deletes no files: its files move to where the folder was (its parent, or the top
 * level), and its subfolders become top-level folders.
 */
export function folderDeletePlan(folderId: string, folders: FolderLite[]): { assetsTo: string | null; lift: string[] } | null {
  const folder = folders.find((f) => f.id === folderId);
  if (!folder) return null;
  return { assetsTo: folder.parentId, lift: folders.filter((f) => f.parentId === folderId).map((f) => f.id) };
}

/** The next free "New folder", "New folder 2", ... among `names` (case ignored). */
export function nextFolderName(names: string[]): string {
  const taken = new Set(names.map((n) => n.toLowerCase()));
  if (!taken.has('new folder')) return 'New folder';
  for (let i = 2; ; i++) if (!taken.has(`new folder ${i}`)) return `New folder ${i}`;
}

export type DeleteGuard = { ok: true } | { ok: false; status: 409; message: string; count: number };

/** A file in use is only removed when the person said "remove anyway" (`force`). */
export function deleteGuard(usedIn: number, force: boolean): DeleteGuard {
  if (usedIn <= 0 || force) return { ok: true };
  const places = usedIn === 1 ? '1 place' : `${usedIn} places`;
  return { ok: false, status: 409, count: usedIn, message: `Used in ${places}. Removing it leaves a gap there. Remove anyway?` };
}

/** Image, video or sound from a stored file name's extension; null for anything else. */
export function kindOfFile(file: string): 'image' | 'video' | 'sound' | null {
  const ext = /\.([a-z0-9]+)$/i.exec(file)?.[1]?.toLowerCase() ?? '';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext)) return 'image';
  if (['mp4', 'webm'].includes(ext)) return 'video';
  if (['mp3', 'wav', 'm4a', 'ogg', 'aac'].includes(ext)) return 'sound';
  return null;
}

const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', aac: 'audio/aac',
};
export const mimeOfFile = (file: string): string => MIME[/\.([a-z0-9]+)$/i.exec(file)?.[1]?.toLowerCase() ?? ''] ?? '';

/** Scene media is public by unguessable name (controllers/setupAssetController.ts SERVED). */
const SCENE_SERVED = /^\/api\/setups\/assets\/([0-9a-f-]{36}\.(png|jpg|gif|webp|svg|mp4|webm)|s-[0-9a-f-]{36}\.(mp3|wav|m4a|ogg|aac))$/;
/** The editor's private sound files (utils/editSounds.ts soundFileOf). */
const EDITOR_SOUND = /^\/api\/setups\/assets\/[0-9a-f-]{36}\.(mp3|wav|m4a|ogg|aac)$/;

/** Which of an asset's addresses a scene (or a brand, an edit background, an audiogram) can load, if any. */
export const sceneSrcOf = (srcs: string[]): string | null => srcs.find((s) => SCENE_SERVED.test(s)) ?? null;
/** Which of an asset's addresses an edit's added sound may point at, if any. */
export const editorSoundSrcOf = (srcs: string[]): string | null => srcs.find((s) => EDITOR_SOUND.test(s)) ?? null;
