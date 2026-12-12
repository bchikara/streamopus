/**
 * Export options beyond the kind of file: platform presets, frame rate, a part
 * of the edit, the still frame and the GIF. Pure rules and words for the export
 * sheet (components/tape/edit/export/ExportOptions.tsx); the server checks the
 * same rules (backend services/export/exportOptions.ts).
 * Checked by lib/edit/__checks__/export-options.check.mjs.
 *
 * Why these choices (research 2026-11-24): Clipchamp exports every video at a
 * fixed 30 fps and its users ask for 24, 25 and 60; iMovie users fight a fixed
 * 16:9 frame and get black bars on vertical clips; Descript lets the
 * composition pick 23.98 to 60 fps and greys out what the source cannot give;
 * Riverside exports a constant 24 fps; CapCut's presets are one click per
 * platform. So: a preset sets the canvas, resolution, frame rate and loudness
 * in one click and says what it set, every detail stays editable, 30 stays the
 * default, and 60 is offered only when something was recorded that fast (else
 * every frame would be shown twice in a file twice the size).
 */

import { editedLength } from './clipTime';
import type { EditDoc, EditFormat } from './doc';

export type Rate = 24 | 25 | 30 | 50 | 60;
export type RateChoice = 'source' | Rate;
export type GifRate = 10 | 15 | 20 | 25;
export type GifWidth = 320 | 480 | 640;
export interface EditedRange { from: number; to: number }

export const DEFAULT_RATE = 30;
export const GIF_MAX_SEC = 15;
export const GIF_RATES: Array<{ id: GifRate; label: string }> = [{ id: 10, label: '10' }, { id: 15, label: '15' }, { id: 20, label: '20' }, { id: 25, label: '25' }];
export const GIF_WIDTHS: Array<{ id: GifWidth; label: string }> = [{ id: 320, label: 'Small' }, { id: 480, label: 'Medium' }, { id: 640, label: 'Large' }];

interface Media { fps?: number }
interface PersonMedia { video?: Media; screen?: Media }

/** The fastest picture in the edit's sources, frames per second; null when none was measured (recorded in Cue: 30). */
export function sourceFps(take: { people: PersonMedia[] }): number | null {
  let best: number | null = null;
  for (const p of take.people) for (const m of [p.video, p.screen]) if (m?.fps && m.fps > 0 && (best === null || m.fps > best)) best = m.fps;
  return best;
}

/** The export rate that matches the source (the server's rule): 23.976 makes 24, 29.97 makes 30, 59.94 makes 60, unknown is 30. */
export function matchRate(fps: number | null): Rate {
  if (!fps || !Number.isFinite(fps)) return DEFAULT_RATE;
  if (fps >= 60) return 60;
  const rates: Rate[] = [24, 25, 30, 50, 60];
  return rates.reduce((best, r) => (Math.abs(r - fps) < Math.abs(best - fps) ? r : best), rates[0]);
}

export const allowsHighRate = (fps: number | null): boolean => (fps ?? 0) >= 47.5;

const fpsText = (fps: number) => (Number.isInteger(fps) ? String(fps) : fps.toFixed(2).replace(/0$/, ''));

/** The frame-rate choices: match source (saying what that is), 24, 25, 30 and 60 (only with a fast source). */
export function rateOptions(source: number | null): Array<{ id: RateChoice; label: string }> {
  return [
    { id: 'source', label: `Match source (${matchRate(source)})` },
    { id: 24, label: '24' }, { id: 25, label: '25' }, { id: 30, label: '30' },
    ...(allowsHighRate(source) ? [{ id: 60 as const, label: '60' }] : []),
  ];
}

/** One line under the frame-rate choice. */
export function rateHint(choice: RateChoice, source: number | null): string {
  const src = source ? `Your footage is ${fpsText(source)} fps.` : 'Recorded in Cue at 30 fps.';
  const high = allowsHighRate(source) ? '' : ' 60 is not offered: nothing here was recorded that fast, so every frame would be shown twice in a file twice the size.';
  const rate = choice === 'source' ? matchRate(source) : choice;
  const what = rate === 24 ? 'The film look.' : rate === 25 ? 'The European TV rate.' : rate === 30 ? 'What phones and most platforms use.' : 'Smooth motion for games and sport.';
  return `${what} ${src}${high}`;
}

/** The rate number a choice exports at. */
export const rateOf = (choice: RateChoice, source: number | null): Rate => (choice === 'source' ? matchRate(source) : choice);

/** Where each clip plays in the edit, EDITED seconds. */
export function clipSpan(doc: Pick<EditDoc, 'clips'>, clipId: string): EditedRange | null {
  let at = 0;
  for (const c of doc.clips) {
    const len = editedLength(c); // speed, reverse and freeze frames (clipTime.ts)
    if (c.id === clipId) return { from: at, to: at + len };
    at += len;
  }
  return null;
}

/** The part the editor has picked, EDITED seconds: a selected stretch, or a selected clip. Null for nothing (or less than a frame). */
export function pickedRange(selection: unknown, doc: Pick<EditDoc, 'clips'>): EditedRange | null {
  const s = selection as { kind?: string; from?: number; to?: number; id?: string } | null;
  if (!s) return null;
  const r = s.kind === 'range' && typeof s.from === 'number' && typeof s.to === 'number' ? { from: Math.min(s.from, s.to), to: Math.max(s.from, s.to) } : s.kind === 'clip' && s.id ? clipSpan(doc, s.id) : null;
  return r && r.to - r.from >= 0.05 ? r : null;
}

const two = (n: number) => String(n).padStart(2, '0');
/** "0:12", "1:02:09", with tenths when asked ("0:12.4"). */
export function stamp(sec: number, tenths = false): string {
  const t = Math.max(0, sec);
  const whole = Math.floor(t);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = `${two(whole % 60)}${tenths ? `.${Math.floor((t - whole) * 10)}` : ''}`;
  return h > 0 ? `${h}:${two(m)}:${s}` : `${m}:${s}`;
}
export const rangeText = (r: EditedRange) => `${stamp(r.from)} to ${stamp(r.to)}`;

/** Why a GIF cannot be made of this part, or ''. */
export function gifProblem(range: EditedRange | null, total: number): string {
  const len = range ? range.to - range.from : total;
  if (len <= GIF_MAX_SEC + 0.0005) return '';
  return range
    ? `A GIF can be up to ${GIF_MAX_SEC} seconds; this part is ${Math.ceil(len)}. Select a shorter part on the timeline.`
    : `A GIF can be up to ${GIF_MAX_SEC} seconds. Select a part of the timeline first (drag across it, or click a clip).`;
}

/** A GIF's height at a width, for the canvas's shape. */
export function gifSize(format: EditFormat, width: GifWidth): string {
  const ratio = format === 'portrait' ? 16 / 9 : format === 'square' ? 1 : 9 / 16;
  const h = Math.round((width * ratio) / 2) * 2;
  return `${width} × ${h}`;
}

/** About how big a GIF will be (palette GIFs of talking footage run about 0.4 to 1.2 bits per pixel per frame); a range, never a promise. */
export function gifEstimate(seconds: number, width: GifWidth, fps: GifRate, format: EditFormat): string {
  const ratio = format === 'portrait' ? 16 / 9 : format === 'square' ? 1 : 9 / 16;
  const pixels = width * width * ratio * fps * seconds;
  const mb = (bits: number) => (pixels * bits) / 8 / 1e6;
  const fmt = (n: number) => (n < 1 ? `${Math.max(0.1, Math.round(n * 10) / 10)}` : `${Math.round(n)}`);
  return `about ${fmt(mb(0.4))} to ${fmt(mb(1.2))} MB`;
}

export type PresetId = 'youtube' | 'vertical' | 'square' | 'podcast';
export interface Preset {
  id: PresetId; label: string; short: string;
  kind: 'video' | 'audio'; format?: EditFormat; resolution?: '1080p'; rate?: RateChoice; audioFormat?: 'mp3'; loudness: EditDoc['audio']['loudness']; chapters: boolean;
}

/** One click per place the file is going. Loudness: what each platform plays at (-14 LUFS video platforms, -16 podcast apps). */
export const PRESETS: Preset[] = [
  { id: 'youtube', label: 'YouTube', short: '16:9', kind: 'video', format: 'landscape', resolution: '1080p', rate: 'source', loudness: '-14', chapters: true },
  { id: 'vertical', label: 'Shorts, Reels, TikTok', short: '9:16', kind: 'video', format: 'portrait', resolution: '1080p', rate: 30, loudness: '-14', chapters: false },
  { id: 'square', label: 'Square', short: '1:1', kind: 'video', format: 'square', resolution: '1080p', rate: 30, loudness: '-14', chapters: false },
  { id: 'podcast', label: 'Podcast', short: 'MP3', kind: 'audio', audioFormat: 'mp3', loudness: '-16', chapters: true },
];

const FORMAT_WORDS: Record<EditFormat, string> = { landscape: 'landscape 16:9 canvas', portrait: 'portrait 9:16 canvas', square: 'square 1:1 canvas' };

/** What a preset sets, in one sentence ("Sets a landscape 16:9 canvas, 1080p, match source frame rate, -14 LUFS and chapters."). */
export function presetText(p: Preset, chaptersExist: boolean): string {
  const parts = p.kind === 'video'
    ? [p.format ? FORMAT_WORDS[p.format] : '', p.resolution ?? '', p.rate === 'source' ? 'the source frame rate' : `${p.rate} fps`, 'MP4']
    : ['audio only', 'MP3'];
  parts.push(`${p.loudness} LUFS`);
  if (p.chapters && chaptersExist) parts.push('chapters');
  const list = parts.filter(Boolean);
  return `Sets ${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}.${p.kind === 'video' && p.format ? ' Changing the canvas changes the edit, as the canvas buttons under the preview do.' : ''}`;
}

/** `codec`: a video preset is an MP4 (H.264), so another codec means no preset is in effect. */
export interface Picked { kind: string; format: EditFormat; resolution: string; rate: RateChoice; audioFormat: string; loudness: string; codec?: string }

/** The preset the current choices amount to, if any (so the row shows which one is in effect). */
export function presetOf(c: Picked): PresetId | null {
  const hit = PRESETS.find((p) => p.kind === c.kind && p.loudness === c.loudness && (p.kind === 'audio'
    ? p.audioFormat === c.audioFormat
    : p.format === c.format && p.resolution === c.resolution && p.rate === c.rate && (c.codec ?? 'h264') === 'h264'));
  return hit?.id ?? null;
}

/**
 * A video's codec and quality (backend services/export/codecs.ts). Research 2026-11-25: Premiere's and
 * Resolve's delivery pages and Descript's export lead with H.264 and keep the rest one click away; HEVC halves
 * the file and is what iPhones record; ProRes 422 is what editors hand between apps (Riverside and Descript
 * offer it for editing in another app); WebM is the open web format. Quality is three plain words, as
 * Descript's and Clipchamp's are, never a CRF number; sizes are said as ranges, because they depend on the footage.
 * DNxHR (rec-pro-codecs, 2026-12-11) is Avid's editing codec, next to ProRes; both are on Pro and up
 * (backend services/export/proCodecLimits.ts) and both say up front how big and slow they are (proCodecWarning),
 * as Resolve's and Premiere's export pages show the estimated size before you commit.
 */
export type Codec = 'h264' | 'hevc' | 'prores' | 'vp9' | 'dnxhr';
export type Quality = 'standard' | 'high' | 'small';
export const DEFAULT_CODEC: Codec = 'h264';
export const DEFAULT_QUALITY: Quality = 'standard';

export const CODECS: Array<{ id: Codec; label: string; ext: 'mp4' | 'mov' | 'webm'; hint: string }> = [
  { id: 'h264', label: 'H.264', ext: 'mp4', hint: 'MP4 that plays everywhere. The right choice for uploading and sharing.' },
  { id: 'hevc', label: 'HEVC', ext: 'mp4', hint: 'MP4 at about half the size for the same look. Plays on Apple devices, recent Windows and Android; some older players cannot open it.' },
  { id: 'prores', label: 'ProRes', ext: 'mov', hint: 'ProRes 422 MOV with uncompressed sound, for finishing in Premiere, Resolve or Final Cut. Very large; not for uploading.' },
  { id: 'dnxhr', label: 'DNxHR', ext: 'mov', hint: 'DNxHR MOV with uncompressed sound, for Avid Media Composer, Resolve and Premiere on Windows. Very large; not for uploading.' },
  { id: 'vp9', label: 'WebM', ext: 'webm', hint: 'VP9 with Opus sound, the open web format. Plays in browsers; QuickTime and Apple Photos do not open it.' },
];
/** The editing codecs: huge, intra-frame, PCM sound; on Pro and up. */
export const PRO_CODECS: readonly Codec[] = ['prores', 'dnxhr'];
export const isProCodec = (c: Codec): boolean => PRO_CODECS.includes(c);
/** What separate tracks can be made in: H.264 as recorded, or an editing codec. */
export const TRACK_CODECS: readonly Codec[] = ['h264', 'prores', 'dnxhr'];
export const QUALITIES: Array<{ id: Quality; label: string }> = [{ id: 'standard', label: 'Standard' }, { id: 'high', label: 'High' }, { id: 'small', label: 'Smaller file' }];

/** The codecs to offer: what the server says its ffmpeg can make (all of them until it has answered), H.264 always. */
export function codecsOffered(available: Codec[] | null): typeof CODECS {
  return CODECS.filter((c) => c.id === DEFAULT_CODEC || !available || available.includes(c.id));
}

export const codecExt = (codec: Codec): string => CODECS.find((c) => c.id === codec)?.ext ?? 'mp4';

/** One line under the quality choice. */
export function qualityHint(codec: Codec, quality: Quality): string {
  if (codec === 'dnxhr') return quality === 'high' ? 'DNxHR HQX: 10-bit, for grading.' : quality === 'small' ? 'DNxHR SQ: lighter, fine for offline editing.' : 'DNxHR HQ: the usual editing master.';
  if (codec === 'prores') return quality === 'high' ? 'ProRes 422 HQ: for grading and heavy effects.' : quality === 'small' ? 'ProRes 422 LT: lighter, still fine for editing.' : 'ProRes 422: the usual editing master.';
  return quality === 'high' ? 'Fewer compression marks, a larger file. For archiving or re-editing.' : quality === 'small' ? 'A smaller file with a little more softness. For quick shares and slow connections.' : 'Looks clean on every platform at a sensible size.';
}

/** Megabits per second at 1920 × 1080, 30 fps (ProRes: Apple's published rates for 422 LT / 422 / 422 HQ). */
const MBPS: Record<Codec, Record<Quality, number>> = {
  h264: { small: 3, standard: 6, high: 10 },
  hevc: { small: 1.8, standard: 3.5, high: 6 },
  vp9: { small: 1.8, standard: 3.5, high: 6 },
  prores: { small: 102, standard: 147, high: 220 },
  // DNxHR is constant rate; measured with ffmpeg's dnxhd at 1920 x 1080, 30 fps (2026-12-11): SQ 145, HQ and HQX 220.
  dnxhr: { small: 145, standard: 220, high: 220 },
};
/** The sound's megabits per second: AAC 192k, PCM 48 kHz stereo 16-bit, Opus 160k. */
const AUDIO_MBPS: Record<Codec, number> = { h264: 0.192, hevc: 0.192, vp9: 0.16, prores: 1.536, dnxhr: 1.536 };

const sizeText = (mb: number) => (mb >= 1000 ? `${(Math.round(mb / 100) / 10).toFixed(1).replace(/\.0$/, '')} GB` : `${mb < 1 ? Math.max(0.1, Math.round(mb * 10) / 10) : Math.round(mb)} MB`);

/**
 * About how big a video will be: a range, never a promise. ProRes is near constant (within a tenth either way);
 * the others depend on how much moves, from half to one and a half times the usual rate.
 */
export function videoEstimate(seconds: number, pixels: number, fps: number, codec: Codec, quality: Quality): string {
  const scale = (pixels / (1920 * 1080)) * (fps / 30);
  const mbps = MBPS[codec][quality] * scale + AUDIO_MBPS[codec];
  const mb = (mbps * Math.max(0, seconds)) / 8;
  const [lo, hi] = isProCodec(codec) ? [0.9, 1.1] : [0.5, 1.5];
  return `about ${sizeText(mb * lo)} to ${sizeText(mb * hi)}`;
}

/** Megabytes a video will be at its usual rate (the middle of videoEstimate's range). */
export function videoMegabytes(seconds: number, pixels: number, fps: number, codec: Codec, quality: Quality): number {
  const scale = (pixels / (1920 * 1080)) * (fps / 30);
  return ((MBPS[codec][quality] * scale + AUDIO_MBPS[codec]) * Math.max(0, seconds)) / 8;
}

/** A file this big gets a warning whatever the codec (about a single-layer Blu-ray, or a phone's free space). */
export const LARGE_FILE_MB = 4000;
/** Download speed the time is said at: a common home connection. */
const DOWNLOAD_MBPS = 50;
/**
 * The editing codecs' encode time as a share of the edit's length at 1080p30, as a range (measured 2026-12-11 with
 * two threads: prores_ks 1.1x, dnxhd 0.2x; the layout and the join add to it, more cores take from it).
 */
const RENDER_X: Record<'prores' | 'dnxhr', [number, number]> = { prores: [0.6, 1.6], dnxhr: [0.2, 0.6] };

const minutes = (sec: number) => (sec < 90 ? 'about a minute' : `about ${Math.round(sec / 60)} min`);

/**
 * The warning under the editing codecs and any very large file: how big, about how long to make and to download.
 * Null for an ordinary H.264, HEVC or WebM file.
 */
export function sizeWarning(seconds: number, pixels: number, fps: number, codec: Codec, quality: Quality): string | null {
  const mb = videoMegabytes(seconds, pixels, fps, codec, quality);
  if (!isProCodec(codec) && mb < LARGE_FILE_MB) return null;
  const size = sizeText(mb);
  const download = minutes((mb * 8) / DOWNLOAD_MBPS);
  if (!isProCodec(codec)) return `Large file: about ${size}, ${download} to download at ${DOWNLOAD_MBPS} Mbps.`;
  const scale = (pixels / (1920 * 1080)) * (fps / 30);
  const [lo, hi] = RENDER_X[codec as 'prores' | 'dnxhr'].map((x) => x * scale * seconds);
  const make = lo < 90 && hi < 90 ? 'a minute or two' : `${Math.max(1, Math.round(lo / 60))} to ${Math.max(2, Math.round(hi / 60))} min`;
  return `${mb >= LARGE_FILE_MB ? 'Very large file' : 'Large file'}: about ${size}. Takes ${make} to make and ${download} to download at ${DOWNLOAD_MBPS} Mbps. Keep room on your drive.`;
}
