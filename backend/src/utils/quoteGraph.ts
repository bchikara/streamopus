import { assColor, assEscape, assTime, assTagColor } from './clipCaptions';
import { QUOTE_LINE_HEIGHT, charWidthOf, quoteGeometry, type QuoteGeometry, type QuoteStyle } from './quoteCard';
import { fitText, plainText, wrapQuote, NAME_MAX, type FittedText } from './quoteText';

/**
 * A quote card as libass text and an ffmpeg filtergraph: the background
 * colour (or the dimmed picture on the poster layout), the accent panel, the
 * round photo or picture panel, the logo, then the words burned in by libass
 * (the same burn as clip captions). A still card is one frame written as PNG;
 * the video card is the same picture for the line's length with its sound,
 * each word lighting up as it is said. Pure; checked by
 * utils/__checks__/quote-text.check.ts and services/__checks__/quote-render.check.mjs.
 */

export const QUOTE_FPS = 30;
/** A word not yet said is drawn at this ASS alpha (0 opaque, 255 clear). */
export const UNSAID_ALPHA = 0xb4;
const LIGHT_UP_MS = 140;

export interface QuoteWords {
  /** The card's quote, already tidied (utils/quoteText tidyQuote). */
  text: string;
  speaker: string;
  show: string;
}

/** When each shown word is said, seconds from the start of the video; empty for a still card. */
export type WordTimes = ReadonlyArray<{ start: number; end: number }>;

export interface QuoteAssInput {
  style: QuoteStyle;
  words: QuoteWords;
  geometry: QuoteGeometry;
  /** Length of the event; a still card uses 1 s. */
  durationSec: number;
  /** Video only: when each word of the quote is said. */
  times?: WordTimes;
}

/** Layouts that draw no big mark wrap the line in curly quotes. */
export const quoteShown = (text: string, g: QuoteGeometry): string => (g.mark ? text : wrapQuote(text));

/** The quote fitted to its box at this layout and font. */
export function fitQuote(text: string, g: QuoteGeometry, font: string): FittedText {
  return fitText(quoteShown(text, g), { width: g.text.w, height: g.text.h }, { charWidth: charWidthOf(font), lineHeight: QUOTE_LINE_HEIGHT }, { min: g.fontMin, max: g.fontMax });
}

/**
 * Word timing for the shown words: by position when the counts match the
 * spoken words, else spread evenly over the line (an edited quote still
 * lights up word by word, in step with the speech overall).
 */
export function timesForWords(shownCount: number, spoken: WordTimes, durationSec: number): Array<{ start: number; end: number }> {
  if (shownCount <= 0) return [];
  if (spoken.length === shownCount) return spoken.map((w) => ({ start: w.start, end: w.end }));
  const from = spoken.length ? spoken[0].start : 0;
  const to = spoken.length ? spoken[spoken.length - 1].end : durationSec;
  const step = Math.max(0.05, (to - from) / shownCount);
  return Array.from({ length: shownCount }, (_, i) => ({ start: from + i * step, end: from + (i + 1) * step }));
}

function quoteEvent(fit: FittedText, i: QuoteAssInput): string {
  const g = i.geometry;
  const blockH = fit.lines.length * fit.size * QUOTE_LINE_HEIGHT;
  const y = Math.round(g.text.y + Math.max(0, (g.text.h - blockH) / 2));
  const x = g.align === 'center' ? Math.round(g.text.x + g.text.w / 2) : g.text.x;
  const lead = `{\\an${g.align === 'center' ? 8 : 7}\\pos(${x},${y})\\fs${fit.size}}`;
  const total = fit.lines.reduce((n, l) => n + l.split(' ').length, 0);
  const times = i.times ? timesForWords(total, i.times, i.durationSec) : null;
  let n = 0;
  const lines = fit.lines.map((line) => line.split(' ').map((word) => {
    const w = assEscape(word);
    if (!times) return w;
    const t = times[n++];
    const at = Math.max(0, Math.round(t.start * 1000));
    return `{\\alpha&H${UNSAID_ALPHA.toString(16).toUpperCase()}&\\t(${at},${at + LIGHT_UP_MS},\\alpha&H00&)}${w}`;
  }).join(' '));
  return `Dialogue: 1,${assTime(0)},${assTime(i.durationSec)},Quote,,0,0,0,,${lead}${lines.join('\\N')}`;
}

function bylineEvent(i: QuoteAssInput): string | null {
  const g = i.geometry;
  const speaker = assEscape(plainText(i.words.speaker, NAME_MAX));
  const show = assEscape(plainText(i.words.show, NAME_MAX));
  if (!speaker && !show) return null;
  const b = g.byline;
  const accent = g.picture?.dim ? '#FFFFFF' : i.style.accent;
  const showPart = `{\\b0\\fs${Math.round(b.size * 0.85)}\\c${assTagColor(accent)}}${show}`;
  const body = [speaker, show ? showPart : ''].filter(Boolean).join('\\N');
  return `Dialogue: 1,${assTime(0)},${assTime(i.durationSec)},Byline,,0,0,0,,{\\an${b.align === 'center' ? 8 : 7}\\pos(${b.x},${b.y})\\fs${b.size}}${body}`;
}

function styleLine(name: string, font: string, size: number, colour: string, bold: boolean): string {
  return [`Style: ${name}`, font, size, assColor(colour), assColor(colour), assColor('#000000'), assColor('#000000', 0xff), bold ? -1 : 0, 0, 0, 0, 100, 100, 0, 0, 1, 0, 0, 7, 0, 0, 0, 1].join(',');
}

/** The whole card's text as one ASS file. */
export function quoteAss(i: QuoteAssInput): string {
  const g = i.geometry;
  const textColour = g.picture?.dim ? '#FFFFFF' : i.style.text;
  const fit = fitQuote(i.words.text, g, i.style.font);
  const events = [quoteEvent(fit, i)];
  if (g.mark) events.push(`Dialogue: 0,${assTime(0)},${assTime(i.durationSec)},Mark,,0,0,0,,{\\an7\\pos(${g.mark.x},${g.mark.y})\\fs${g.mark.size}}“`);
  const byline = bylineEvent(i);
  if (byline) events.push(byline);
  const markColour = g.panel && g.mark && !g.picture ? i.style.background : i.style.accent;
  return [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${g.width}`, `PlayResY: ${g.height}`,
    'WrapStyle: 2', 'ScaledBorderAndShadow: yes', 'YCbCr Matrix: TV.709', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    styleLine('Quote', i.style.font, fit.size, textColour, true),
    styleLine('Mark', i.style.font, g.mark?.size ?? 100, markColour, true),
    styleLine('Byline', i.style.font, g.byline.size, textColour, true),
    '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events, '',
  ].join('\n');
}

export interface QuoteGraphInput {
  geometry: QuoteGeometry;
  style: QuoteStyle;
  durationSec: number;
  /** Sound inputs, ffmpeg inputs 0..voices-1 (0 for a still card). */
  voices: number;
  /** ffmpeg input index of the picture and the logo, or null. */
  pictureInput: number | null;
  logoInput: number | null;
  /** The ASS file in ffmpeg's working folder: a plain name, never a path. */
  assFile: string;
  still: boolean;
}

const ffColor = (hex: string): string => `0x${hex.replace('#', '').toUpperCase()}`;
const ASS_FILE = /^[A-Za-z0-9._-]+\.ass$/;
/** Soft-edged circle: alpha 255 inside the radius, fading over one pixel. */
const ROUND_ALPHA = "geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='255*clip(W/2-hypot(X-W/2,Y-H/2)+0.5,0,1)'";

function pictureChain(i: QuoteGraphInput, chains: string[]): string | null {
  const p = i.geometry.picture;
  if (!p || i.pictureInput === null) return null;
  const fill = `scale=${p.w}:${p.h}:force_original_aspect_ratio=increase,crop=${p.w}:${p.h},setsar=1,format=rgba`;
  const extra = p.round ? `,${ROUND_ALPHA}` : p.dim ? ',drawbox=x=0:y=0:w=iw:h=ih:color=black@0.55:t=fill' : '';
  chains.push(`[${i.pictureInput}:v]${fill}${extra}[pic]`);
  return `overlay=x=${p.x}:y=${p.y}:format=auto:eof_action=repeat`;
}

function audioChains(voices: number): string[] {
  if (voices <= 0) return [];
  if (voices === 1) return ['[0:a]aresample=48000[aout]'];
  const ins = Array.from({ length: voices }, (_, k) => `[${k}:a]`).join('');
  return [`${ins}amix=inputs=${voices}:duration=longest:normalize=0,alimiter=limit=0.95,aresample=48000[aout]`];
}

/** The filtergraph: outputs [vout], and [aout] when there is sound. */
export function buildQuoteGraph(i: QuoteGraphInput): string {
  if (!ASS_FILE.test(i.assFile)) throw new Error(`Quote text file name not allowed: ${i.assFile}`);
  if (!(i.durationSec > 0)) throw new Error('A quote card needs a positive length');
  const g = i.geometry;
  const chains: string[] = [...audioChains(i.voices)];
  const d = (Math.round(i.durationSec * 1000) / 1000).toString();
  let label = 'base';
  chains.push(`color=c=${ffColor(i.style.background)}:s=${g.width}x${g.height}:r=${QUOTE_FPS}:d=${d},format=rgba[base]`);
  const panel = g.panel ? `drawbox=x=${g.panel.x}:y=${g.panel.y}:w=${g.panel.w}:h=${g.panel.h}:color=${ffColor(i.style.accent)}:t=fill` : null;
  const overlayPic = pictureChain(i, chains);
  const step = (filter: string, extraIn = ''): void => {
    const next = `s${chains.length}`;
    chains.push(`[${label}]${extraIn}${filter}[${next}]`);
    label = next;
  };
  // The poster's dimmed picture is the background; the accent bar goes over it. Elsewhere the panel is under the picture.
  if (overlayPic && g.picture?.dim) step(overlayPic, '[pic]');
  if (panel) step(panel);
  if (overlayPic && !g.picture?.dim) step(overlayPic, '[pic]');
  if (g.logo && i.logoInput !== null) {
    chains.push(`[${i.logoInput}:v]scale=-2:${g.logo.h},format=rgba[logo]`);
    step(`overlay=x=main_w-overlay_w-${g.logo.right}:y=${g.logo.y}:format=auto:eof_action=repeat`, '[logo]');
  }
  chains.push(`[${label}]ass=${i.assFile},format=${i.still ? 'rgb24' : 'yuv420p'}[vout]`);
  return chains.join(';');
}

/** Geometry for a style and the pictures actually available (a missing photo falls back to no picture). */
export const geometryFor = (style: QuoteStyle, has: { picture: boolean; logo: boolean }): QuoteGeometry =>
  quoteGeometry(style, { picture: has.picture && style.picture !== 'none', logo: has.logo && style.logo });
