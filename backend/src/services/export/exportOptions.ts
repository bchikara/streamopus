import type { PlanSource } from './planTimeline';
import { cleanCues, type FileCue } from '../../utils/subtitleFile';
import { CODECS, DEFAULT_CODEC, DEFAULT_QUALITY, isProCodec, QUALITIES, type Codec, type Quality } from './codecs';

/**
 * What an export may be asked for beyond its kind (POST /api/edits/:id/exports):
 * frame rate, a part of the edit, the frame of a still, a GIF's size and
 * frame rate, chapters, the preset it came from, and a video's codec and quality. Pure (checked by
 * __checks__/export-range.check.ts). Every option is left out of the stored
 * export when it is the old behaviour (30 fps, the whole edit), so exports
 * started without them are made exactly as before.
 */

export const VIDEO_RATES = [24, 25, 30, 50, 60] as const;
export const GIF_RATES = [10, 15, 20, 25] as const;
export const GIF_WIDTHS = [320, 480, 640] as const;
export const PRESETS = ['youtube', 'vertical', 'square', 'podcast'] as const;
export const DEFAULT_FPS = 30;
export const GIF_MAX_SEC = 15;

/** The fastest picture on the canvas, frames per second (null when none was measured: recorded in Cue, 30). */
export function sourceRate(sources: ReadonlyArray<Pick<PlanSource, 'people'>>): number | null {
  let best: number | null = null;
  for (const src of sources) for (const p of src.people) for (const m of [p.video, p.screen]) if (m?.fps && m.fps > 0 && (best === null || m.fps > best)) best = m.fps;
  return best;
}

/**
 * The export rate that matches a source rate: 23.976 and 24 make 24, 25 makes 25, 29.97 and 30 make 30,
 * 50 makes 50, 59.94 and 60 make 60. Odd rates go to the nearest of these (a 120 fps phone clip makes 60);
 * an unknown rate is 30, what Cue records at.
 */
export function matchRate(fps: number | null): number {
  if (!fps || !Number.isFinite(fps)) return DEFAULT_FPS;
  const rates = [24, 25, 30, 50, 60];
  if (fps >= 60) return 60;
  return rates.reduce((best, r) => (Math.abs(r - fps) < Math.abs(best - fps) ? r : best), rates[0]);
}

/** 50 and 60 are offered only when something on the canvas was recorded that fast: otherwise each frame would just be shown twice, in a file twice the size. */
export const allowsHighRate = (source: number | null): boolean => (source ?? 0) >= 47.5;

/** Captions as files: `sidecar` writes SRT and VTT next to the file, `track` a subtitle track inside the MP4. `cues`: the editor's, EDITED seconds of the whole edit. */
export interface SubtitleOptions { cues: FileCue[]; sidecar: boolean; track: boolean; language?: string }
export interface ExportOptions { /** A timeline export copies the original media into it. */ withMedia?: boolean; fps?: number; range?: { from: number; to: number }; at?: number; gifWidth?: number; chapters?: boolean; preset?: string; subtitles?: SubtitleOptions; /** Video only (codecs.ts); absent: H.264, standard. */ codec?: Codec; quality?: Quality }
type Kind = 'video' | 'audio' | 'tracks' | 'still' | 'gif' | 'timeline';

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const round3 = (n: number) => Math.round(n * 1000) / 1000;

function rangeOf(raw: unknown, lengthSec: number): { from: number; to: number } | null | string {
  if (raw === undefined || raw === null) return null;
  const r = raw as { from?: unknown; to?: unknown };
  if (!finite(r.from) || !finite(r.to)) return 'Choose the part to export again.';
  const from = round3(Math.max(0, r.from));
  const to = round3(Math.min(lengthSec, r.to));
  if (to - from < 0.05) return 'The part you chose is too short to export. Choose a longer part.';
  // The whole edit asked as a range is the whole edit.
  return from <= 0.0005 && to >= lengthSec - 0.0005 ? null : { from, to };
}

/** The frame rate asked for, as stored (undefined: 30), or why it cannot be used. */
function rateOf(raw: unknown, kind: Kind, source: number | null): number | undefined | string {
  if (kind === 'gif') {
    const fps = raw === undefined ? 15 : raw;
    return (GIF_RATES as readonly unknown[]).includes(fps) ? (fps as number) : 'Choose 10, 15, 20 or 25 frames per second for a GIF.';
  }
  if (kind !== 'video' && kind !== 'still') return undefined;
  const fps = raw === 'source' ? matchRate(source) : raw === undefined ? DEFAULT_FPS : raw;
  if (!(VIDEO_RATES as readonly unknown[]).includes(fps)) return 'Choose match source, 24, 25, 30 or 60 frames per second.';
  if ((fps as number) > 30 && !allowsHighRate(source)) return 'Nothing in this edit was recorded at 50 or 60 frames per second. Choose 30 or match source.';
  return fps === DEFAULT_FPS ? undefined : (fps as number);
}

/**
 * The options of one export request, checked against the edit (`lengthSec`, EDITED seconds) and the
 * fastest source; or the reason, in words for the person, that they cannot be used.
 */
export function exportOptions(body: Record<string, unknown>, kind: Kind, lengthSec: number, source: number | null, audioFormat?: string): ExportOptions | string {
  const out: ExportOptions = {};
  const fps = rateOf(body.fps, kind, source);
  if (typeof fps === 'string') return fps;
  if (fps !== undefined) out.fps = fps;
  if (kind === 'video' || kind === 'audio' || kind === 'gif') {
    const range = rangeOf(body.range, lengthSec);
    if (typeof range === 'string') return range;
    if (range) out.range = range;
  }
  if (kind === 'still') {
    if (!finite(body.at)) return 'Move the playhead to the frame you want, then export it.';
    out.at = round3(Math.min(Math.max(0, body.at), Math.max(0, lengthSec - 0.001)));
  }
  if (kind === 'gif') {
    const span = out.range ? out.range.to - out.range.from : lengthSec;
    if (span > GIF_MAX_SEC + 0.0005) return 'A GIF can be up to 15 seconds. Select a part of 15 seconds or less on the timeline.';
    const width = body.gifWidth === undefined ? 480 : body.gifWidth;
    if (!(GIF_WIDTHS as readonly unknown[]).includes(width)) return 'Choose a GIF width of 320, 480 or 640 pixels.';
    out.gifWidth = width as number;
  }
  if (kind === 'timeline' && body.withMedia === true) out.withMedia = true;
  if (body.chapters === true && (kind === 'video' || kind === 'timeline' || (kind === 'audio' && audioFormat !== 'wav'))) out.chapters = true;
  if (typeof body.preset === 'string' && (PRESETS as readonly string[]).includes(body.preset)) out.preset = body.preset;
  const enc = encodingOf(body, kind);
  if (typeof enc === 'string') return enc;
  Object.assign(out, enc);
  const subtitles = subtitlesOf(body.subtitles, kind);
  if (typeof subtitles === 'string') return subtitles;
  if (subtitles) out.subtitles = subtitles;
  return out;
}

/**
 * The codec and quality of a video (codecs.ts). A video export takes any; separate tracks (each person's raw
 * camera and screen, for finishing elsewhere) take H.264 or an editing codec, ProRes or DNxHR (rec-pro-codecs).
 * A GIF, a still, audio and a timeline are always made the one way, so asking another codec for them is refused
 * rather than quietly ignored. Nothing is stored for H.264 at standard quality, so those exports are made
 * exactly as before.
 */
export function encodingOf(body: Record<string, unknown>, kind: Kind): { codec?: Codec; quality?: Quality } | string {
  const codec = body.codec === undefined ? DEFAULT_CODEC : body.codec;
  const quality = body.quality === undefined ? DEFAULT_QUALITY : body.quality;
  if (!(CODECS as readonly unknown[]).includes(codec)) return 'Choose H.264, HEVC, ProRes, DNxHR or WebM.';
  if (!(QUALITIES as readonly unknown[]).includes(quality)) return 'Choose Standard, High or Smaller file.';
  if (kind === 'tracks' && codec === DEFAULT_CODEC && quality !== DEFAULT_QUALITY) return 'Separate tracks in H.264 are made one way. Choose ProRes or DNxHR to pick a quality.';
  if (kind === 'tracks' && codec !== DEFAULT_CODEC && !isProCodec(codec as Codec)) return 'Separate tracks come as H.264, ProRes or DNxHR.';
  if (kind !== 'video' && kind !== 'tracks') return codec === DEFAULT_CODEC && quality === DEFAULT_QUALITY ? {} : 'Codec and quality are for video exports. Choose Video, or leave them as they are.';
  return { ...(codec !== DEFAULT_CODEC ? { codec: codec as Codec } : {}), ...(quality !== DEFAULT_QUALITY ? { quality: quality as Quality } : {}) };
}

/**
 * Captions files asked for with the export (the editor sends its cues, made by the same engine that draws
 * the burned-in captions): next to a video or an audio file, and as a track inside an MP4. Nothing is
 * stored when neither is asked for, or when the edit has no captions to write.
 */
function subtitlesOf(raw: unknown, kind: Kind): SubtitleOptions | null | string {
  if (raw === undefined || raw === null || (kind !== 'video' && kind !== 'audio')) return null;
  const r = raw as { cues?: unknown; sidecar?: unknown; track?: unknown; language?: unknown };
  const sidecar = r.sidecar === true;
  const track = r.track === true && kind === 'video';
  if (!sidecar && !track) return null;
  const cues = cleanCues(r.cues);
  if (typeof cues === 'string') return cues;
  if (cues.length === 0) return null;
  const language = typeof r.language === 'string' && /^[a-zA-Z]{2,3}([-_][a-zA-Z0-9]{2,8})?$/.test(r.language) ? r.language : undefined;
  return { cues, sidecar, track, ...(language ? { language } : {}) };
}

/** What makes two requests the same export (the controller's activeKey): two different ones may run side by side. */
export function optionsKey(o: ExportOptions): string {
  const key = [...(o.withMedia ? ['m'] : []), o.fps ?? '', o.range ? `${o.range.from}-${o.range.to}` : '', o.at ?? '', o.gifWidth ?? '', o.chapters ? 'ch' : ''].join(':');
  const coded = o.codec || o.quality ? `${key}:${o.codec ?? ''}-${o.quality ?? ''}` : key;
  return o.subtitles ? `${coded}:cc${o.subtitles.sidecar ? 'f' : ''}${o.subtitles.track ? 't' : ''}` : coded;
}
