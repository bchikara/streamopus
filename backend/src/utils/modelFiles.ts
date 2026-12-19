/**
 * 3D model files for the 3D source (tracker live-presentation-misc): glTF 2.0,
 * as one binary .glb or a self-contained .gltf. The type is decided by the
 * content, never the name. A .gltf that points at other files (a .bin, its
 * textures) cannot be drawn from one upload, and files that need a decoder Cue
 * does not ship (Draco, meshopt, Basis textures) would load as nothing on air,
 * so both are refused with what to do instead. Pure: checked by
 * utils/__checks__/live-sources.check.ts.
 */

export const MAX_MODEL_BYTES = 25 * 1024 * 1024;
export const MODEL_MIME = { glb: 'model/gltf-binary', gltf: 'model/gltf+json' } as const;
export type ModelExt = keyof typeof MODEL_MIME;

/** Extensions three.js draws only with a decoder loaded from elsewhere. */
const NEEDS_DECODER: Record<string, string> = {
  KHR_draco_mesh_compression: 'Draco compression',
  EXT_meshopt_compression: 'meshopt compression',
  KHR_meshopt_compression: 'meshopt compression',
  KHR_texture_basisu: 'Basis (KTX2) textures',
};

export type ModelCheck = { ok: true; ext: ModelExt } | { ok: false; status: number; message: string };
const refuse = (message: string, status = 400): ModelCheck => ({ ok: false, status, message });

const WRONG = 'Use a 3D model in glTF 2.0: a .glb file, or a .gltf with everything inside it.';

/** The JSON part of a .glb, or null when the container is not one. */
function glbJson(b: Buffer): string | null {
  if (b.length < 20 || b.toString('latin1', 0, 4) !== 'glTF') return null;
  if (b.readUInt32LE(4) !== 2 || b.readUInt32LE(8) !== b.length) return null;
  const len = b.readUInt32LE(12);
  if (b.readUInt32LE(16) !== 0x4e4f534a || 20 + len > b.length) return null;
  return b.toString('utf8', 20, 20 + len);
}

function readJson(text: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(text);
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch { return null; }
}

const urisOf = (doc: Record<string, unknown>, key: 'buffers' | 'images'): unknown[] =>
  (Array.isArray(doc[key]) ? (doc[key] as unknown[]) : []).map((x) => (typeof x === 'object' && x !== null ? (x as { uri?: unknown }).uri : undefined));

/** What is wrong with a glTF document for drawing on air, or null when nothing is. */
function problemOf(doc: Record<string, unknown>, binary: boolean): string | null {
  const asset = doc.asset as { version?: unknown } | undefined;
  if (!asset || typeof asset.version !== 'string' || !asset.version.startsWith('2')) return 'This is not a glTF 2.0 model. Export it again as glTF 2.0 (.glb).';
  const required = Array.isArray(doc.extensionsRequired) ? doc.extensionsRequired.map(String) : [];
  const decoder = required.find((e) => NEEDS_DECODER[e]);
  if (decoder) return `This model uses ${NEEDS_DECODER[decoder]}, which the stream cannot draw. Export it again without compression.`;
  const outside = [...urisOf(doc, 'buffers'), ...urisOf(doc, 'images')].some((u) => typeof u === 'string' && !u.startsWith('data:'));
  if (outside) return binary ? 'This .glb points at other files. Export it again with textures embedded.' : 'This .gltf points at other files (a .bin or textures). Export it as one .glb file instead.';
  return null;
}

/** Checks an uploaded file as a 3D model and says how to store it. */
export function checkModel(buffer: Buffer): ModelCheck {
  if (buffer.length > MAX_MODEL_BYTES) return refuse('3D models can be up to 25 MB. Export it with smaller textures.', 413);
  const json = glbJson(buffer);
  if (json !== null) {
    const doc = readJson(json);
    if (!doc) return refuse(WRONG);
    const problem = problemOf(doc, true);
    return problem ? refuse(problem) : { ok: true, ext: 'glb' };
  }
  const text = buffer.toString('utf8').replace(/^﻿/, '').trimStart();
  if (!text.startsWith('{')) return refuse(WRONG);
  const doc = readJson(text);
  if (!doc) return refuse(WRONG);
  const problem = problemOf(doc, false);
  return problem ? refuse(problem) : { ok: true, ext: 'gltf' };
}
