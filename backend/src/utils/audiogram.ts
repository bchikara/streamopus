import { ASPECTS, type AspectId } from './platformFormats';
import { CAPTION_FONT, ENCODING_AUTO_DIRECTION, assColor, assEscape, assTime, cleanCaptionText, type CaptionWordIn } from './clipCaptions';

/**
 * Audiograms: a clip of a take made for sharing a moment that has no picture
 * worth showing (an audio-only take, a podcast answer). A still background,
 * the show title and the speaker on top, a waveform that moves with the sound
 * in the middle, and the clip's animated captions burned in at the bottom.
 *
 * Reference: Headliner and Descript audiograms (background or cover art,
 * title, bars or a line driven by the audio, captions), Riverside Magic
 * Audiograms (one shape per platform). Pure: no database, no ffmpeg (checked
 * by utils/__checks__/audiogram.check.ts). Mirrored in frontend
 * lib/clips/audiogram.ts for the preview.
 */

export const AUDIOGRAM_ASPECTS = ['9:16', '1:1', '16:9'] as const satisfies readonly AspectId[];
export type AudiogramAspect = (typeof AUDIOGRAM_ASPECTS)[number];
export const AUDIOGRAM_WAVES = ['bars', 'line'] as const;
export type AudiogramWave = (typeof AUDIOGRAM_WAVES)[number];

export const AUDIOGRAM_LIME = '#C7F000';
export const AUDIOGRAM_FPS = 30;
export const TITLE_MAX = 80;
export const SPEAKER_MAX = 60;
/** Mixed sounds beyond this are left out (a big panel would be a wall of inputs to ffmpeg). */
export const MAX_VOICES = 8;

export interface AudiogramStyle {
  /** Shapes it is made in, in AUDIOGRAM_ASPECTS order; never empty. */
  formats: AudiogramAspect[];
  /** Background colour, '#rrggbb'; under the image when there is one. */
  background: string;
  /** A stored picture (/api/setups/assets/<file>) behind everything, dimmed; '' for the plain colour. */
  image: string;
  wave: AudiogramWave;
  waveColor: string;
  /** The show's name, at the top. '' leaves it out. */
  title: string;
  /** Who is talking, under the title. '' leaves it out. */
  speaker: string;
}

export const DEFAULT_AUDIOGRAM: AudiogramStyle = {
  formats: ['9:16'], background: '#121316', image: '', wave: 'bars', waveColor: AUDIOGRAM_LIME, title: '', speaker: '',
};

const HEX = /^#[0-9a-f]{6}$/i;
const IMAGE = /^\/api\/setups\/assets\/[\w-]+\.(png|jpg|webp)$/;
export const isAudiogramAspect = (v: unknown): v is AudiogramAspect => typeof v === 'string' && (AUDIOGRAM_ASPECTS as readonly string[]).includes(v);
const text = (v: unknown, max: number): string => (typeof v === 'string' ? cleanCaptionText(v).slice(0, max).trim() : '');

/** The stored image's file name, or null for anything that is not a picture Cue stored (GIF and SVG are left out: one frame, no script). */
export function imageFile(url: string): string | null {
  return IMAGE.test(url) ? url.slice('/api/setups/assets/'.length) : null;
}

/**
 * A style from whatever was sent, every field checked; `base` fills what is
 * missing or wrong. Returns the message to show for a field that cannot be
 * used at all (no shape chosen).
 */
export function sanitizeAudiogram(input: unknown, base: AudiogramStyle = DEFAULT_AUDIOGRAM): AudiogramStyle | string {
  const b = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  let formats = base.formats;
  if (b.formats !== undefined) {
    if (!Array.isArray(b.formats)) return 'Choose at least one shape.';
    formats = AUDIOGRAM_ASPECTS.filter((a) => (b.formats as unknown[]).includes(a));
    if (!formats.length) return 'Choose at least one shape: 9:16, 1:1 or 16:9.';
  }
  return {
    formats: [...formats],
    background: typeof b.background === 'string' && HEX.test(b.background) ? b.background.toUpperCase() : base.background,
    image: b.image === '' ? '' : typeof b.image === 'string' && imageFile(b.image) ? b.image : base.image,
    wave: (AUDIOGRAM_WAVES as readonly unknown[]).includes(b.wave) ? (b.wave as AudiogramWave) : base.wave,
    waveColor: typeof b.waveColor === 'string' && HEX.test(b.waveColor) ? b.waveColor.toUpperCase() : base.waveColor,
    title: b.title !== undefined ? text(b.title, TITLE_MAX) : base.title,
    speaker: b.speaker !== undefined ? text(b.speaker, SPEAKER_MAX) : base.speaker,
  };
}

/** Everything that changes the picture, as one string: a made file whose key differs is out of date. */
export function audiogramLook(style: AudiogramStyle): string {
  return [style.background, style.image, style.wave, style.waveColor, style.title, style.speaker].join('|');
}

/** Who talks longest inside the range (merged speakers count as one); '' when nobody is named. */
export function mainSpeaker(words: ReadonlyArray<CaptionWordIn>, startSec: number, endSec: number): string {
  const time = new Map<string, number>();
  for (const w of words) {
    if (!w.speaker || w.end <= startSec || w.start >= endSec) continue;
    time.set(w.speaker, (time.get(w.speaker) ?? 0) + (Math.min(w.end, endSec) - Math.max(w.start, startSec)));
  }
  let best = '';
  let most = 0;
  for (const [who, sec] of time) if (sec > most) { best = who; most = sec; }
  // Diarization labels with no name ("SPEAKER_01") are not worth printing.
  return /^speaker[_ ]?\d+$/i.test(best) ? '' : best;
}

/** Relative luminance of '#rrggbb', 0 (black) to 1 (white). */
export function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

/** Title colour: black on a light plain background, white on a dark one or a (dimmed) picture. */
export function textColorFor(style: Pick<AudiogramStyle, 'background' | 'image'>): string {
  return !style.image && luminance(style.background) > 0.45 ? '#0A0A0A' : '#FFFFFF';
}

/** Where things sit in one shape, as shares of the picture (the preview uses the same numbers). */
interface ShapeLayout { titleTop: number; titleFont: number; waveMid: number; waveHeight: number; waveWidth: number; bars: number }
const SHAPES: Readonly<Record<AudiogramAspect, ShapeLayout>> = {
  '9:16': { titleTop: 0.13, titleFont: 0.06, waveMid: 0.47, waveHeight: 0.16, waveWidth: 0.82, bars: 36 },
  '1:1': { titleTop: 0.08, titleFont: 0.055, waveMid: 0.45, waveHeight: 0.24, waveWidth: 0.82, bars: 40 },
  '16:9': { titleTop: 0.09, titleFont: 0.036, waveMid: 0.47, waveHeight: 0.3, waveWidth: 0.7, bars: 56 },
};

export interface AudiogramLayout {
  width: number; height: number;
  /** Title block: top edge and font sizes, pixels. */
  titleY: number; titleSize: number; speakerSize: number;
  /** The waveform box, pixels; even sizes for the encoder. */
  waveX: number; waveY: number; waveW: number; waveH: number;
  /** Bars: how many, and the width of one bar plus its gap. */
  bars: number; barStep: number; barGap: number;
}

const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2);

export function audiogramLayout(aspect: AudiogramAspect): AudiogramLayout {
  const { width, height } = ASPECTS[aspect];
  const s = SHAPES[aspect];
  const barStep = Math.max(4, Math.floor((width * s.waveWidth) / s.bars));
  const waveW = barStep * s.bars;
  const waveH = even(height * s.waveHeight);
  const titleSize = Math.round(width * s.titleFont);
  return {
    width, height,
    titleY: Math.round(height * s.titleTop), titleSize, speakerSize: Math.round(titleSize * 0.7),
    waveX: Math.round((width - waveW) / 2), waveY: even(height * s.waveMid - waveH / 2), waveW, waveH,
    bars: s.bars, barStep, barGap: Math.max(2, Math.round(barStep * 0.3)),
  };
}

/**
 * The title and speaker as an ASS file (libass, the same burn as captions):
 * one event for the whole length, top centre, the speaker smaller and in the
 * wave colour under the title. Null when both are empty.
 */
export function labelsAss(style: AudiogramStyle, aspect: AudiogramAspect, durationSec: number): string | null {
  const title = assEscape(cleanCaptionText(style.title));
  const speaker = assEscape(cleanCaptionText(style.speaker));
  if (!title && !speaker) return null;
  const l = audiogramLayout(aspect);
  const margin = Math.round(l.width * 0.08);
  const speakerLine = `{\\fs${l.speakerSize}\\b0\\c${assColor(style.image || luminance(style.background) <= 0.45 ? style.waveColor : '#4A4E55').replace('&H00', '&H')}&}${speaker}`;
  const body = [title, speaker ? speakerLine : ''].filter(Boolean).join('\\N');
  return [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${l.width}`, `PlayResY: ${l.height}`,
    'WrapStyle: 0', 'ScaledBorderAndShadow: yes', 'YCbCr Matrix: TV.709', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ['Style: Label', CAPTION_FONT, l.titleSize, assColor(textColorFor(style)), assColor(textColorFor(style)), assColor('#000000'), assColor('#000000', 0xff), -1, 0, 0, 0, 100, 100, 0, 0, 1, 0, 0, 8, margin, margin, l.titleY, ENCODING_AUTO_DIRECTION].join(','),
    '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    `Dialogue: 0,${assTime(0)},${assTime(durationSec + 1)},Label,,0,0,0,,${body}`, '',
  ].join('\n');
}

const ffColor = (hex: string): string => `0x${hex.replace('#', '').toUpperCase()}`;
const sec = (n: number): string => (Math.round(n * 1000) / 1000).toString();
const FILE = /^[A-Za-z0-9._-]+\.ass$/;

export interface AudiogramGraphInput {
  aspect: AudiogramAspect;
  durationSec: number;
  style: AudiogramStyle;
  /** Sound inputs, ffmpeg inputs 0..voices-1, mixed into one. */
  voices: number;
  /** A picture is ffmpeg input `voices` (looped). */
  hasImage: boolean;
  /** ASS files in ffmpeg's working folder: plain names, never paths. */
  labelsFile?: string | null;
  captionsFile?: string | null;
}

/** The sound: every voice mixed at full level (each person's own mic), split for the file and the waveform. */
function audioChain(voices: number): string[] {
  const n = Math.max(1, voices);
  const mix = n === 1 ? '[0:a]anull[mix]' : `${Array.from({ length: n }, (_, i) => `[${i}:a]`).join('')}amix=inputs=${n}:duration=longest:normalize=0,alimiter=limit=0.95[mix]`;
  return [mix, '[mix]aresample=48000,asplit=2[aout][wsrc]'];
}

function backgroundChain(i: AudiogramGraphInput, l: AudiogramLayout): string {
  const plain = `color=c=${ffColor(i.style.background)}:s=${l.width}x${l.height}:r=${AUDIOGRAM_FPS}:d=${sec(i.durationSec)}`;
  if (!i.hasImage) return `${plain}[bg]`;
  // Cover-filled, then dimmed so the title, bars and captions stay readable on any picture.
  return `[${Math.max(1, i.voices)}:v]scale=${l.width}:${l.height}:force_original_aspect_ratio=increase,crop=${l.width}:${l.height},setsar=1,fps=${AUDIOGRAM_FPS},format=rgba,`
    + `drawbox=x=0:y=0:w=iw:h=ih:color=black@0.45:t=fill,trim=duration=${sec(i.durationSec)}[bg]`;
}

/**
 * Bars: the spectrum of the voice band (resampled to 11 kHz so the bars cover
 * speech, not the empty top of the range) drawn at one pixel per bar, scaled
 * up without smoothing, cut into bars with transparent gaps, and mirrored so
 * they grow from the middle. Line: the sound wave itself, centred. Both read
 * the sound as one channel: with stereo (every extracted voice is) each filter
 * draws the second channel in its own default colour and the bars come out white.
 * The bars are trimmed to the cut: ffmpeg 6.1 (Ubuntu 24.04) ends showfreqs with a
 * timestamp far past the sound (2,644 s for 6 s), and fps then repeats the last
 * frame up to it, about 80,000 frames held in memory (3.5 GB, more on longer cuts).
 */
function waveChain(i: AudiogramGraphInput, l: AudiogramLayout): string {
  const color = ffColor(i.style.waveColor);
  if (i.style.wave === 'line') {
    return `[wsrc]aformat=channel_layouts=mono,showwaves=s=${l.waveW}x${l.waveH}:mode=cline:rate=${AUDIOGRAM_FPS}:scale=sqrt:draw=full:colors=${color},format=rgba[wave]`;
  }
  const half = even(l.waveH / 2);
  return `[wsrc]aresample=11025,aformat=channel_layouts=mono,showfreqs=s=${l.bars}x64:mode=bar:ascale=sqrt:fscale=log:win_size=1024:colors=${color},fps=${AUDIOGRAM_FPS},trim=duration=${sec(i.durationSec)},`
    + `scale=${l.waveW}:${half}:flags=neighbor,drawgrid=w=${l.barStep}:h=ih+2:t=${l.barGap}:color=black@0:replace=1,format=rgba,split[wtop][wlow];`
    + '[wlow]vflip[wflip];[wtop][wflip]vstack[wave]';
}

/**
 * The whole filtergraph for one shape: background, waveform over it, the
 * title and speaker, then the captions, in one encode. Outputs [vout] and
 * [aout]. ASS files are named relative to ffmpeg's working folder and checked,
 * never escaped.
 */
export function buildAudiogramGraph(i: AudiogramGraphInput): string {
  if (!(i.durationSec > 0)) throw new Error('An audiogram needs a positive length');
  const l = audiogramLayout(i.aspect);
  const burns: string[] = [];
  for (const file of [i.labelsFile, i.captionsFile]) {
    if (!file) continue;
    if (!FILE.test(file)) throw new Error(`Captions file name not allowed: ${file}`);
    burns.push(`ass=${file}`);
  }
  const compose = [`overlay=x=${l.waveX}:y=${l.waveY}:format=auto:eof_action=pass`, ...burns, 'format=yuv420p'].join(',');
  return [
    ...audioChain(i.voices),
    backgroundChain(i, l),
    waveChain(i, l),
    `[bg][wave]${compose}[vout]`,
  ].join(';');
}
