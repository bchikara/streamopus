import { randomUUID } from 'crypto';
import { deleteObject, getSmallObject, putBuffer } from './r2Service';
import { KEY_PREFIX } from './setupAssets';
import { MAX_MODEL_BYTES, MODEL_MIME, checkModel, type ModelExt } from '../utils/modelFiles';
import { refuseStorage } from './usage';
import { registerAsset } from './assets/registry';
import type { AssetOwner } from './assets/owner';

/**
 * 3D models for the 3D source, stored beside scene media as
 * `m-<uuid>.glb|gltf` (utils/modelFiles.ts decides what may be stored). A 3D
 * loader fetches the file from script, which a browser allows across origins
 * only with CORS, so models are sent by the API itself like brand fonts, not
 * by a redirect to storage. Public by unguessable name: the stream renderer
 * has no account.
 *
 * Who may upload (security review 2026-12-19): a full account only (routes/setupRoutes.ts
 * fullAccountOnly) that is not read-only (requireActive 'upload', the uploader pays), and the
 * file counts against the uploader's storage: it is refused past the plan's storage and kept as
 * an asset-library row with its size (hidden from the library's list, counted in its total,
 * deleted with the account).
 */

export type StoredModel = { ok: true; url: string } | { ok: false; status: number; message: string };

export async function storeModel(buffer: Buffer): Promise<StoredModel> {
  const checked = checkModel(buffer);
  if (!checked.ok) return checked;
  const file = `m-${randomUUID()}.${checked.ext}`;
  await putBuffer(`${KEY_PREFIX}${file}`, buffer, MODEL_MIME[checked.ext]);
  return { ok: true, url: `/api/setups/assets/${file}` };
}

const SERVED = /^m-[0-9a-f-]{36}\.(glb|gltf)$/;

/** A stored model's bytes and type by its served name, or null. */
export async function modelFile(file: string): Promise<{ body: Buffer; type: string } | null> {
  const m = SERVED.exec(file);
  if (!m) return null;
  const body = await getSmallObject(`${KEY_PREFIX}${file}`, MAX_MODEL_BYTES);
  return body ? { body, type: MODEL_MIME[m[1] as ModelExt] } : null;
}

/** Stores and removes a model file (acceptModel). Injectable for checks. */
export interface ModelDeps {
  store: (buffer: Buffer) => Promise<StoredModel>;
  remove: (url: string) => Promise<unknown>;
  register: typeof registerAsset;
}
const R2_DEPS: ModelDeps = { store: storeModel, remove: (url) => deleteObject(`${KEY_PREFIX}${url.slice('/api/setups/assets/'.length)}`), register: registerAsset };

/**
 * One upload: refused when it would take the owner past their plan's storage (tracks plus the
 * asset library, services/usage.ts storageBytes), stored, then registered with its size. A file
 * whose library row cannot be written is deleted again: nothing is kept that storage does not count.
 */
export async function acceptModel(owner: AssetOwner, buffer: Buffer, name: string, deps: ModelDeps = R2_DEPS): Promise<StoredModel> {
  const full = await refuseStorage(String(owner.userId), buffer.length);
  if (full) return { ok: false, status: 402, message: full };
  const r = await deps.store(buffer);
  if (!r.ok) return r;
  const row = await deps.register(owner, { src: r.url, kind: 'model', name, sizeBytes: buffer.length, mime: r.url.endsWith('.glb') ? MODEL_MIME.glb : MODEL_MIME.gltf, source: 'scene' });
  if (row) return r;
  await deps.remove(r.url).catch(() => undefined);
  return { ok: false, status: 500, message: 'Could not save that model. Try again.' };
}
