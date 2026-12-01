/**
 * Audio enhance on a take (backend GET/POST /api/recordings/:id/enhance-audio):
 * the answer read safely, and the words the session page shows. Pure, so the
 * check can pin them (lib/enhance/__checks__/enhance-view.check.mjs).
 *
 * The result line follows Auphonic's production report: the numbers that
 * changed, before and after, in plain words (speakers' levels, loudness),
 * never a wall of meters.
 */

export type EnhanceTarget = 'podcast' | 'video';
export type EnhanceStatus = 'none' | 'queued' | 'preparing' | 'ready' | 'error';

export interface Loudness { lufs: number; truePeak: number }
export interface Rendition {
  target: EnhanceTarget;
  lufs: number;
  status: EnhanceStatus;
  progress: number;
  stale?: boolean;
  sizeBytes?: number;
  measured?: { before: Loudness; after: Loudness; spreadBefore: number; spreadAfter: number | null };
}
export interface EnhanceSummary { canEnhance: boolean; voices: number; renditions: Rendition[] }

export const TARGET_LABEL: Record<EnhanceTarget, string> = { podcast: 'Podcast', video: 'Video' };
export const TARGET_HINT: Record<EnhanceTarget, string> = { podcast: '-16 LUFS, Apple Podcasts and Spotify', video: '-14 LUFS, YouTube and social' };

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const STATUSES: readonly EnhanceStatus[] = ['none', 'queued', 'preparing', 'ready', 'error'];

function loudness(v: unknown): Loudness | null {
  if (!isRec(v)) return null;
  const lufs = num(v.lufs);
  const truePeak = num(v.truePeak);
  return lufs === undefined || truePeak === undefined ? null : { lufs, truePeak };
}

function rendition(v: unknown): Rendition | null {
  if (!isRec(v) || (v.target !== 'podcast' && v.target !== 'video') || !STATUSES.includes(v.status as EnhanceStatus)) return null;
  const m = isRec(v.measured) ? v.measured : null;
  const before = m ? loudness(m.before) : null;
  const after = m ? loudness(m.after) : null;
  return {
    target: v.target, lufs: num(v.lufs) ?? (v.target === 'podcast' ? -16 : -14), status: v.status as EnhanceStatus, progress: Math.min(1, Math.max(0, num(v.progress) ?? 0)),
    ...(v.stale === true ? { stale: true } : {}), ...(num(v.sizeBytes) ? { sizeBytes: num(v.sizeBytes) } : {}),
    ...(m && before && after ? { measured: { before, after, spreadBefore: num(m.spreadBefore) ?? 0, spreadAfter: num(m.spreadAfter) ?? null } } : {}),
  };
}

/** The server's answer, or null when it is not one. */
export function parseSummary(body: unknown): EnhanceSummary | null {
  if (!isRec(body) || !Array.isArray(body.renditions)) return null;
  const renditions = body.renditions.map(rendition).filter((r): r is Rendition => r !== null);
  return { canEnhance: body.canEnhance === true, voices: num(body.voices) ?? 0, renditions };
}

export const isWorking = (r: Rendition | undefined): boolean => r?.status === 'queued' || r?.status === 'preparing';

/** "Enhancing… 42%" while it runs; "Waiting to start" before a worker has it. */
export function workingLine(r: Rendition): string {
  if (r.status === 'queued') return 'Waiting to start…';
  return `Enhancing… ${Math.round(r.progress * 100)}%`;
}

const one = (n: number): string => (Math.round(n * 10) / 10).toFixed(1);

/** What changed, in one or two short sentences. */
export function resultLine(r: Rendition, voices: number): string {
  const m = r.measured;
  if (!m) return 'Enhanced.';
  const level = `${one(m.after.lufs)} LUFS, peaks at ${one(m.after.truePeak)} dB.`;
  if (voices < 2 || m.spreadAfter === null) return `Noise and echo reduced. ${level}`;
  if (m.spreadBefore < 1) return `Noise and echo reduced, voices kept level. ${level}`;
  return `Voices now within ${one(m.spreadAfter)} dB of each other (were ${one(m.spreadBefore)} dB apart). ${level}`;
}

/** File size in words for the download ("12.4 MB"). */
export function sizeWords(bytes: number | undefined): string {
  if (!bytes) return '';
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

/** Path of one stored file: the previews play, `download` is the lossless master. */
export const enhancePath = (recordingId: string, target: EnhanceTarget, file: 'before' | 'after' | 'download'): string =>
  `/api/recordings/${recordingId}/enhance-audio/${target}/${file}`;
