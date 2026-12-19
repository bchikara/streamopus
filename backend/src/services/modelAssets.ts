import { randomUUID } from 'crypto';
import { getSmallObject, putBuffer } from './r2Service';
import { KEY_PREFIX } from './setupAssets';
import { MAX_MODEL_BYTES, MODEL_MIME, checkModel, type ModelExt } from '../utils/modelFiles';

/**
 * 3D models for the 3D source, stored beside scene media as
 * `m-<uuid>.glb|gltf` (utils/modelFiles.ts decides what may be stored). A 3D
 * loader fetches the file from script, which a browser allows across origins
 * only with CORS, so models are sent by the API itself like brand fonts, not
 * by a redirect to storage. Public by unguessable name: the stream renderer
 * has no account.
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
