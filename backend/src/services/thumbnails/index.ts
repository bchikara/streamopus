import fs from 'fs';
import os from 'os';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import Brand from '../../models/Brand';
import { MetadataDraft } from '../../models/MetadataDraft';
import { workspaceScope } from '../workspaceAccess';
import { downloadFromR2, uploadDirect } from '../r2Service';
import { imageFile } from '../../utils/audiogram';
import { KEY_PREFIX } from '../setupAssets';
import { llmAvailable } from '../llm';
import { DEFAULT_DESIGN, sanitizeDesign, type ThumbDesign } from '../../utils/thumbDesign';
import type { Candidate } from '../../utils/thumbScore';
import { framePreview, grabFrame, pickFrames } from './frames';
import { encodeUnderCap, previewJpg, renderThumbnail, YOUTUBE_MAX_BYTES, type Encoded, type Rendered, type ThumbFormat } from './render';
import { CUSTOM_PREFIX, fileUrl, mediaInput, scoreContext, setCover, type ThumbTarget } from './targets';
import { embedEpisodeImage } from './episodeImage';
import { logger } from '../../utils/logger';

/**
 * The thumbnail designer's work (routes: routes/thumbnailRoutes.ts): the six
 * best frames, any frame for the scrubber, the drawn cover for the live
 * preview and for download, and setting it as the take's, edit's, export's,
 * episode's or clip's cover. No AI: frames are scored by picture rules
 * (utils/thumbScore.ts); AI title ideas wait for ANTHROPIC_API_KEY and say so.
 */

const CACHE_MS = 15 * 60_000;
const MAX_FRAMES = 40;

interface Cached<T> { value: T; at: number }
const picks = new Map<string, Cached<Candidate[]>>();
const frames = new Map<string, Cached<string>>();
const frameDir = (): string => {
  const dir = path.join(os.tmpdir(), 'cue-thumbs', 'frames');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

function sweep(): void {
  const now = Date.now();
  for (const [k, v] of picks) if (now - v.at > CACHE_MS) picks.delete(k);
  const old = [...frames.entries()].filter(([, v]) => now - v.at > CACHE_MS).map(([k]) => k);
  const extra = [...frames.keys()].slice(0, Math.max(0, frames.size - MAX_FRAMES));
  for (const k of new Set([...old, ...extra])) {
    fs.rmSync(frames.get(k)?.value ?? '', { force: true });
    frames.delete(k);
  }
}

/** A frame time inside the source, or null. */
export function frameTime(target: ThumbTarget, t: unknown): number | null {
  const src = target.source;
  if (!src || typeof t !== 'number' || !Number.isFinite(t)) return null;
  return t >= src.startSec && t <= src.endSec ? Math.round(t * 1000) / 1000 : null;
}

/** The six best frames (cached a quarter hour per source and range). */
export async function candidates(target: ThumbTarget): Promise<Candidate[]> {
  const src = target.source;
  if (!src) return [];
  const key = `${src.key}:${src.startSec}:${src.endSec}`;
  sweep();
  const hit = picks.get(key);
  if (hit) return hit.value;
  const input = await mediaInput(src.key);
  if (!input) return [];
  const started = Date.now();
  const { candidates: list, sampled } = await pickFrames(input, src.startSec, src.endSec, await scoreContext(target));
  picks.set(key, { value: list, at: Date.now() });
  logger.info('Thumbnail frames picked', { kind: target.kind, sampled, picked: list.length, elapsedMs: Date.now() - started });
  return list;
}

/** A small JPEG of one frame for the picker. */
export async function frameJpeg(target: ThumbTarget, t: number): Promise<Buffer | null> {
  const input = target.source ? await mediaInput(target.source.key) : null;
  return input ? framePreview(input, t) : null;
}

/** The full-size frame as a local PNG (cached). */
async function framePng(target: ThumbTarget, t: number): Promise<string | null> {
  const src = target.source;
  if (!src) return null;
  const key = `${src.key}@${t.toFixed(3)}`;
  sweep();
  const hit = frames.get(key);
  if (hit && fs.existsSync(hit.value)) { hit.at = Date.now(); return hit.value; }
  const input = await mediaInput(src.key);
  if (!input) return null;
  const out = path.join(frameDir(), `${uuidv4()}.png`);
  await grabFrame(input, t, out);
  frames.set(key, { value: out, at: Date.now() });
  return out;
}

export interface BrandLook { colors: { accent: string; background: string; text: string }; font: string; logo: string | null }

/** The person's newest brand kit in their current workspace, or null. */
export async function brandLook(userId: string): Promise<BrandLook | null> {
  const brand = await Brand.findOne((await workspaceScope(userId)).filter).sort({ updatedAt: -1 })
    .select('colors fonts logo').lean<{ colors?: Record<string, string>; fonts?: { heading?: string }; logo?: string }>();
  if (!brand) return null;
  return {
    colors: { accent: brand.colors?.accent ?? DEFAULT_DESIGN.accent, background: brand.colors?.background ?? DEFAULT_DESIGN.panel, text: brand.colors?.text ?? DEFAULT_DESIGN.textColor },
    font: brand.fonts?.heading ?? DEFAULT_DESIGN.font,
    logo: brand.logo && imageFile(brand.logo) ? brand.logo : null,
  };
}

/** The brand logo as a local file (cached), or null. */
async function logoPath(userId: string): Promise<string | null> {
  const look = await brandLook(userId);
  const file = look?.logo ? imageFile(look.logo) : null;
  if (!file) return null;
  const key = `logo:${file}`;
  const hit = frames.get(key);
  if (hit && fs.existsSync(hit.value)) return hit.value;
  try {
    const local = await downloadFromR2(`${KEY_PREFIX}${file}`);
    frames.set(key, { value: local, at: Date.now() });
    return local;
  } catch (error) {
    logger.warn('Brand logo not loaded for a thumbnail', { error: (error as Error).message });
    return null;
  }
}

/** The cover drawn full size (call `cleanup`). A frame outside the source draws without a picture. */
export async function draw(target: ThumbTarget, design: ThumbDesign, userId: string): Promise<Rendered> {
  const t = design.t === null ? null : frameTime(target, design.t);
  const [frame, logo] = await Promise.all([t === null ? null : framePng(target, t), design.logo ? logoPath(userId) : null]);
  return renderThumbnail({ design, framePath: frame, logoPath: logo });
}

export const designFrom = (body: unknown, target: ThumbTarget): ThumbDesign => sanitizeDesign(body, { ...DEFAULT_DESIGN, aspect: target.aspect, title: target.name });

/** A small JPEG preview and what the designer should warn about. */
export async function preview(target: ThumbTarget, design: ThumbDesign, userId: string): Promise<{ jpg: Buffer; rendered: Omit<Rendered, 'cleanup' | 'pngPath'> }> {
  const r = await draw(target, design, userId);
  try {
    const { cleanup: _c, pngPath, ...rest } = r;
    return { jpg: await previewJpg(pngPath), rendered: rest };
  } finally {
    r.cleanup();
  }
}

/** The finished file in the asked format, under YouTube's 2 MB. */
export async function finished(target: ThumbTarget, design: ThumbDesign, userId: string, format: ThumbFormat): Promise<Encoded> {
  const r = await draw(target, design, userId);
  try {
    return await encodeUnderCap(r.pngPath, format, YOUTUBE_MAX_BYTES);
  } finally {
    r.cleanup();
  }
}

export interface Applied { url: string; bytes: number; episodeImage: boolean | null }

/** Draws, stores and sets the cover (always JPG, which every place that shows covers reads). */
export async function apply(target: ThumbTarget, design: ThumbDesign, userId: string): Promise<Applied> {
  const enc = await finished(target, design, userId, 'jpg');
  const name = `${uuidv4()}.jpg`;
  const key = `${CUSTOM_PREFIX}${name}`;
  const { Readable } = await import('stream');
  await uploadDirect({ fileName: name, fileType: 'image', mimeType: 'image/jpeg', stream: Readable.from([enc.bytes]), fileSize: enc.bytes.length, customKey: key });
  await setCover(target, key);
  const episodeImage = target.kind === 'episode' && target.audio ? await embedEpisodeImage(target.id, target.audio, enc.bytes) : null;
  return { url: fileUrl(key) ?? '', bytes: enc.bytes.length, episodeImage };
}

/** Title ideas already written for the take (Titles & description), and whether AI writing is set up. */
export async function titleIdeas(target: ThumbTarget): Promise<{ available: boolean; ideas: string[] }> {
  const draft = target.recordingId
    ? await MetadataDraft.findOne({ recordingId: target.recordingId }).select('titles').lean<{ titles?: string[] }>()
    : null;
  return { available: llmAvailable(), ideas: (draft?.titles ?? []).filter((t) => typeof t === 'string' && t.trim()).slice(0, 5) };
}
