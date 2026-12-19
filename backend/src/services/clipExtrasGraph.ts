import { CAPTION_FONT, assColor, assEscape, assTime } from '../utils/clipCaptions';
import { ZOOM_ANCHOR_Y, ZOOM_PEAK, type ZoomMoment } from '../utils/clipZoom';
import { cardWindows, ctaLine, handleLine, type ClipExtras } from '../utils/clipExtras';

/**
 * The ffmpeg pieces of a clip's extras (utils/clipExtras.ts), added to the
 * one filter graph services/clipRenderService.ts runs, so a clip with every
 * extra on is still a single encode:
 *
 * - auto-zoom: a per-frame scale of the finished shape and a crop back to its
 *   size. The crop closes in on the same point the crop window sits at (the
 *   fixed crop position, or Follow the speaker's moving one), so a speaker the
 *   crop is following stays where they are and is never pushed out of frame;
 *   vertically it closes in on the upper part, where faces sit.
 * - the hook title and the end card: one ASS file burned by libass after the captions.
 * - the logo on the end card: an overlay of the brand kit's picture, faded in.
 * - music: the bed looped, set to its level, faded in and out, squeezed by a
 *   sidechain compressor keyed on the voice (it ducks while someone talks),
 *   then mixed under the voice.
 *
 * Pure: strings in, strings out (checked by utils/__checks__/clip-extras.check.ts).
 */

export interface ShapeSize { width: number; height: number }
export interface CardBrand { accent: string; font?: string }

const n4 = (n: number): string => (Math.round(n * 10000) / 10000).toString();

/** The zoom over time as an ffmpeg expression of `t` (commas escaped); null without moments. */
export function zoomExpression(moments: ReadonlyArray<ZoomMoment>): string | null {
  if (!moments.length) return null;
  const s = (from: number, len: number): string => {
    const u = `clip((t-${n4(from)})/${n4(Math.max(0.001, len))}\\,0\\,1)`;
    return `${u}*${u}*(3-2*${u})`;
  };
  const terms = moments.map((m) => `${s(m.inAt, m.peakAt - m.inAt)}-${s(m.outAt, m.endAt - m.outAt)}`);
  return `(1+${n4(ZOOM_PEAK - 1)}*clip(${terms.join('+')}\\,0\\,1))`;
}

/**
 * Punch-in zooms on the finished shape: scaled up per frame by the zoom, then
 * cropped back to the shape around `anchorX` (0 left .. 1 right, an
 * expression or a number) and ZOOM_ANCHOR_Y. Null without moments.
 */
export function zoomFilter(moments: ReadonlyArray<ZoomMoment>, size: ShapeSize, anchorX: string): string | null {
  const z = zoomExpression(moments);
  if (!z) return null;
  const { width: w, height: h } = size;
  return [
    `scale=w=trunc(${w}*${z}/2)*2:h=trunc(${h}*${z}/2)*2:eval=frame`,
    `crop=${w}:${h}:x=(iw-${w})*${anchorX}:y=(ih-${h})*${ZOOM_ANCHOR_Y}`,
  ].join(',');
}

/** Black or white, whichever reads on `hex`. */
export function inkFor(hex: string): string {
  const h = hex.replace('#', '').padEnd(6, '0');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55 ? '#000000' : '#FFFFFF';
}

/** Where the end card's parts sit, in pixels of the made file. */
export function ctaLayout(size: ShapeSize): { fontSize: number; lineY: number; handleY: number; logoTop: number; logoHeight: number } {
  const fontSize = Math.round(Math.min(size.width, size.height) * 0.075);
  const lineY = Math.round(size.height * 0.52);
  const logoHeight = Math.round(Math.min(size.width, size.height) * 0.2);
  return { fontSize, lineY, handleY: lineY + Math.round(fontSize * 1.35), logoTop: lineY - Math.round(fontSize * 0.9) - logoHeight, logoHeight };
}

function styles(size: ShapeSize, brand: CardBrand): string[] {
  const fs = ctaLayout(size).fontSize;
  const font = brand.font ?? CAPTION_FONT;
  const side = Math.round(size.width * 0.08);
  const top = Math.round(size.height * 0.14);
  const fmt = 'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding';
  const hook = ['Style: Hook', font, fs, assColor(inkFor(brand.accent)), assColor('#FFFFFF'), assColor(brand.accent), assColor(brand.accent), -1, 0, 0, 0, 100, 100, 0, 0, 3, Math.round(fs * 0.3), 0, 8, side, side, top, 1];
  const card = ['Style: Card', font, fs, assColor('#FFFFFF'), assColor('#FFFFFF'), assColor('#000000'), assColor('#000000', 0x80), -1, 0, 0, 0, 100, 100, 0, 0, 1, Math.max(2, Math.round(fs * 0.05)), 0, 5, side, side, 0, 1];
  return ['[V4+ Styles]', fmt, hook.join(','), card.join(','), ''];
}

function hookEvent(text: string, from: number, to: number): string {
  const pop = '{\\fad(120,200)\\fscx78\\fscy78\\t(0,220,\\fscx100\\fscy100)}';
  return `Dialogue: 1,${assTime(from)},${assTime(to)},Hook,,0,0,0,,${pop}${assEscape(text)}`;
}

function ctaEvents(extras: ClipExtras, size: ShapeSize, brand: CardBrand, from: number, to: number): string[] {
  const cta = extras.cta;
  if (!cta) return [];
  const l = ctaLayout(size);
  const cx = Math.round(size.width / 2);
  const at = `${assTime(from)},${assTime(to)}`;
  const dim = `{\\an7\\pos(0,0)\\fad(250,0)\\p1\\bord0\\shad0\\1c&H000000&\\1a&H48&}m 0 0 l ${size.width} 0 ${size.width} ${size.height} 0 ${size.height}{\\p0}`;
  const out = [
    `Dialogue: 2,${at},Card,,0,0,0,,${dim}`,
    `Dialogue: 3,${at},Card,,0,0,0,,{\\an5\\pos(${cx},${l.lineY})\\fad(250,0)\\fscx85\\fscy85\\t(0,260,\\fscx100\\fscy100)}${assEscape(ctaLine(cta))}`,
  ];
  const handle = handleLine(cta.handle);
  if (handle) {
    const accent = `${assColor(brand.accent).replace('&H00', '&H')}&`;
    out.push(`Dialogue: 3,${at},Card,,0,0,0,,{\\an5\\pos(${cx},${l.handleY})\\fad(400,0)\\fs${Math.round(l.fontSize * 0.7)}\\c${accent}}${assEscape(handle)}`);
  }
  return out;
}

/** The ASS file of the hook title and the end card for one shape; null when neither shows. */
export function cardsAss(extras: ClipExtras, size: ShapeSize, brand: CardBrand, lengthSec: number): string | null {
  const win = cardWindows(lengthSec, extras);
  const events: string[] = [];
  if (win.hook && extras.hook) events.push(hookEvent(extras.hook.text, win.hook[0], win.hook[1]));
  if (win.cta) events.push(...ctaEvents(extras, size, brand, win.cta[0], win.cta[1]));
  if (!events.length) return null;
  return [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${size.width}`, `PlayResY: ${size.height}`,
    'WrapStyle: 0', 'ScaledBorderAndShadow: yes', 'YCbCr Matrix: TV.709', '',
    ...styles(size, brand),
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events, '',
  ].join('\n');
}

/** The logo on the end card: input `[in]` scaled to the card's logo height, faded in at `fromSec`, over `[base]`. */
export function logoFilter(input: number, base: string, out: string, size: ShapeSize, fromSec: number): string {
  const l = ctaLayout(size);
  const at = n4(fromSec);
  return `[${input}:v]scale=-2:${l.logoHeight},format=rgba,fade=t=in:st=${at}:d=0.3:alpha=1[logo];`
    + `[${base}][logo]overlay=x=(W-w)/2:y=${l.logoTop}:enable=gte(t\\,${at})[${out}]`;
}

/** Sidechain settings: ducks a bed by about 12 dB under normal speech, back up within half a second of a pause. */
export const DUCK = { threshold: 0.02, ratio: 6, attack: 20, release: 400 } as const;
const STEREO = 'aformat=sample_rates=48000:channel_layouts=stereo';

export interface MusicGraph { musicInput: number; level: number; duck: boolean; lengthSec: number; voice: boolean }

/** The bed: its level and fades (the fade out ends on the clip's last frame). */
export function musicBed(m: Pick<MusicGraph, 'level' | 'lengthSec'>): string {
  const outAt = Math.max(0, m.lengthSec - 1.5);
  return `${STEREO},volume=${n4(m.level)},afade=t=in:st=0:d=1,afade=t=out:st=${n4(outAt)}:d=1.5`;
}

export function duckFilter(): string {
  return `sidechaincompress=threshold=${DUCK.threshold}:ratio=${DUCK.ratio}:attack=${DUCK.attack}:release=${DUCK.release}`;
}

/** The sound of a clip with music, ending in `[aout]`: the voice with the bed (ducked under it when asked) mixed beneath. */
export function musicGraph(m: MusicGraph): string {
  const bed = `[${m.musicInput}:a]${musicBed(m)}[bed]`;
  if (!m.voice) return `${bed};[bed]anull[aout]`;
  const mix = 'amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]';
  if (!m.duck) return `[0:a]${STEREO}[voice];${bed};[voice][bed]${mix}`;
  return `[0:a]${STEREO},asplit=2[voice][key];${bed};[bed][key]${duckFilter()}[ducked];[voice][ducked]${mix}`;
}
