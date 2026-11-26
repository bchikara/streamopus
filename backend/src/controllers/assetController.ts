import { Request, Response } from 'express';
import type { IAsset } from '../models/Asset';
import { createFolder, deleteAsset, deleteFolder, findAsset, patchAsset, patchFolder, usageOfAsset, type Outcome } from '../services/assets/manage';
import { assetOwnerOf, type AssetOwner } from '../services/assets/owner';
import { assetView, listLibrary, registerAsset } from '../services/assets/registry';
import { cleanTags, nameFromFile } from '../services/assets/rules';
import { useAsEditorSound, useInBin, useInScene } from '../services/assets/use';
import { storeAsset } from '../services/setupAssets';
import { logger } from '../utils/logger';
import { soundView } from './editSoundController';

/**
 * The asset library over REST (/api/assets): every reusable file the caller uploaded anywhere, its folders,
 * where each is used, and using one in a scene, the editor's sounds or the media bin. Owner only; anything
 * else answers 404 so ids cannot be probed. Service code: services/assets/.
 */

type Handler = (req: Request, res: Response, owner: AssetOwner) => Promise<void>;

/** Signed-in owner, and one plain message for any failure. */
function guarded(what: string, fn: Handler) {
  return async (req: Request, res: Response): Promise<void> => {
    const owner = assetOwnerOf(req);
    if (!owner) { res.status(401).json({ success: false, message: 'Sign in to use your library.' }); return; }
    try { await fn(req, res, owner); } catch (error) {
      logger.error(`Asset library: ${what} failed`, error as Error);
      if (!res.headersSent) res.status(500).json({ success: false, message: `Could not ${what}. Try again.` });
    }
  };
}

function answer<T>(res: Response, r: Outcome<T>, ok: (v: T) => Record<string, unknown>, status = 200): void {
  if (!r.ok) { res.status(r.status).json({ success: false, message: r.message, ...(r.extra ?? {}) }); return; }
  res.status(status).json({ success: true, ...ok(r.value) });
}

const body = (req: Request): Record<string, unknown> => (req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {});
const viewOf = (a: IAsset, usedIn = 0) => assetView(a.toObject() as Parameters<typeof assetView>[0], usedIn);

/** GET /api/assets: files, folders and the storage line. */
export const listAssets = guarded('load your library', async (_req, res, owner) => {
  res.json({ success: true, ...(await listLibrary(owner)) });
});

/** POST /api/assets (multipart `file`, optional `name`, `folderId`, `tags` as a comma list): a new file straight into the library. */
export const uploadAsset = guarded('upload that file', async (req, res, owner) => {
  const file = req.file;
  if (!file) { res.status(400).json({ success: false, message: 'Choose a file.' }); return; }
  const stored = await storeAsset(file.buffer, 'any');
  if (!stored.ok) { res.status(stored.status).json({ success: false, message: stored.message }); return; }
  const b = body(req);
  const tags = cleanTags(typeof b.tags === 'string' ? b.tags.split(',') : []);
  const row = await registerAsset(owner, { src: stored.url, kind: stored.kind, name: nameFromFile(b.name || file.originalname, 'Untitled'), sizeBytes: file.size, source: 'library', tags });
  if (!row) { res.status(500).json({ success: false, message: 'The file was stored but not added to your library. Try again.' }); return; }
  if (typeof b.folderId === 'string' && b.folderId) await patchAsset(owner, String(row._id), { folderId: b.folderId });
  const fresh = await findAsset(owner, String(row._id));
  res.status(201).json({ success: true, asset: viewOf(fresh ?? row) });
});

/** GET /api/assets/:id/usage: the places using it, with links. */
export const assetUsage = guarded('check where it is used', async (req, res, owner) => {
  const a = await findAsset(owner, req.params.id);
  if (!a) { res.status(404).json({ success: false, message: 'Not found' }); return; }
  res.json({ success: true, usages: await usageOfAsset(owner, a) });
});

/** PATCH /api/assets/:id {name?, tags?, folderId?} */
export const updateAsset = guarded('save that change', async (req, res, owner) => {
  const r = await patchAsset(owner, req.params.id, body(req));
  if (!r.ok) { answer(res, r, () => ({})); return; }
  const usedIn = (await usageOfAsset(owner, r.value)).length;
  res.json({ success: true, asset: viewOf(r.value, usedIn) });
});

/** DELETE /api/assets/:id[?force=1]: 409 `in-use` with the places while it is used, unless forced. */
export const removeAsset = guarded('delete that file', async (req, res, owner) => {
  answer(res, await deleteAsset(owner, req.params.id, req.query.force === '1' || req.query.force === 'true'), () => ({}));
});

/** POST /api/assets/:id/use {for: 'scene' | 'editor-sound' | 'bin', editId?} */
export const useAsset = guarded('use that file', async (req, res, owner) => {
  const a = await findAsset(owner, req.params.id);
  if (!a) { res.status(404).json({ success: false, message: 'That file is not in your library any more.' }); return; }
  const b = body(req);
  if (b.for === 'scene') { answer(res, await useInScene(owner, a), (v) => ({ url: v.url })); return; }
  if (b.for === 'editor-sound') { answer(res, await useAsEditorSound(owner, a), (s) => ({ sound: soundView(s.toObject() as Parameters<typeof soundView>[0]) })); return; }
  if (b.for === 'bin') { answer(res, await useInBin(owner, a, b.editId), (v) => ({ recordingId: v.recordingId }), 201); return; }
  res.status(400).json({ success: false, message: 'Say where the file is used: scene, editor-sound or bin.' });
});

/** POST /api/assets/folders {name?, parentId?} */
export const addFolder = guarded('make the folder', async (req, res, owner) => {
  answer(res, await createFolder(owner, body(req)), (f) => ({ folder: f }), 201);
});

/** PATCH /api/assets/folders/:id {name?, parentId?} */
export const updateFolder = guarded('save the folder', async (req, res, owner) => {
  answer(res, await patchFolder(owner, req.params.id, body(req)), (f) => ({ folder: f }));
});

/** DELETE /api/assets/folders/:id: its files move up; nothing is deleted. */
export const removeFolder = guarded('delete the folder', async (req, res, owner) => {
  answer(res, await deleteFolder(owner, req.params.id), () => ({}));
});
