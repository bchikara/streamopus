/**
 * Animated burned-in captions for clips: which words a clip shows, how they
 * are chunked into short phrases, when each word is the spoken one, where the
 * text sits in each shape, and the ASS subtitle file ffmpeg (libass) burns in.
 * Pure, no imports.
 *
 * Twin: frontend/lib/clips/clipCaptions.ts is the same file (checked by
 * utils/__checks__/clip-captions.check.ts). Change both. The review preview
 * draws from the same cues and spans, so what plays is what gets burned.
 *
 * Reference: Submagic and Opus Clip's animated captions (the spoken word in
 * the accent colour with a small pop), CapCut's karaoke fill, the Captions
 * app's calm two-line phrases. Short phrases (max 2 lines of ~5 words), cut
 * on pauses, sentence ends and commas, kept clear of the platform's buttons.
 */

export type ClipCaptionStyle = 'bold-pop' | 'karaoke' | 'clean' | 'boxed';
export type ClipCaptionChoice = ClipCaptionStyle | 'off';

/** How the spoken word shows: pop (accent and a scale pop), fill (karaoke), bold, color (accent). */
export type CaptionMotion = 'pop' | 'fill' | 'bold' | 'color';

export interface ClipCaptionPreset {
  readonly id: ClipCaptionStyle;
  readonly label: string;
  readonly upper: boolean;
  readonly bold: boolean;
  /** '#rrggbb' */
  readonly text: string;
  readonly active: string;
  readonly outline: string;
  /** A box behind each line, or null. */
  readonly box: string | null;
  /** Outline width as a share of the font size. */
  readonly stroke: number;
  readonly shadow: boolean;
  readonly motion: CaptionMotion;
}

export const CAPTION_LIME = '#C7F000';

export const CLIP_CAPTION_PRESETS: readonly ClipCaptionPreset[] = [
  { id: 'bold-pop', label: 'Bold pop', upper: true, bold: true, text: '#FFFFFF', active: CAPTION_LIME, outline: '#000000', box: null, stroke: 0.08, shadow: true, motion: 'pop' },
  { id: 'karaoke', label: 'Karaoke', upper: false, bold: true, text: '#FFFFFF', active: CAPTION_LIME, outline: '#000000', box: null, stroke: 0.07, shadow: false, motion: 'fill' },
  { id: 'clean', label: 'Clean', upper: false, bold: false, text: '#FFFFFF', active: '#FFFFFF', outline: '#000000', box: null, stroke: 0.045, shadow: true, motion: 'bold' },
  { id: 'boxed', label: 'Boxed', upper: false, bold: true, text: '#FFFFFF', active: CAPTION_LIME, outline: '#000000', box: '#000000', stroke: 0, shadow: false, motion: 'color' },
];

export const CAPTION_CHOICES: readonly ClipCaptionChoice[] = ['off', ...CLIP_CAPTION_PRESETS.map((p) => p.id)];
export const isCaptionChoice = (v: unknown): v is ClipCaptionChoice => typeof v === 'string' && (CAPTION_CHOICES as readonly string[]).includes(v);
export const captionPreset = (id: string | null | undefined): ClipCaptionPreset | null => CLIP_CAPTION_PRESETS.find((p) => p.id === id) ?? null;

/**
 * The preset in the workspace's brand kit: the spoken word takes the kit's
 * accent where the preset uses Cue's lime (Clean keeps its plain white).
 * Without a kit, or with a colour that is not '#rrggbb', the preset as is.
 */
export function brandedPreset(preset: ClipCaptionPreset, accent?: string | null): ClipCaptionPreset {
  if (!accent || !/^#[0-9a-f]{6}$/i.test(accent) || preset.active !== CAPTION_LIME) return preset;
  return { ...preset, active: accent.toUpperCase() };
}

/** The font the file asks libass for; the preview names the same family first. */
export const CAPTION_FONT = 'Inter';
export const MAX_LINE_WORDS = 5;
export const MAX_LINES = 2;
/** A silence this long starts a new phrase. */
export const PAUSE_SEC = 0.6;
/** A phrase stays up this long after its last word, unless the next one starts first. */
export const HOLD_SEC = 0.4;
/** Shortest time a phrase is shown. */
export const MIN_CUE_SEC = 0.3;
/** Bold pop: the spoken word grows to POP_PEAK in POP_UP_SEC, then settles at POP_REST by POP_DOWN_SEC (percent). */
export const POP_PEAK = 118;
export const POP_REST = 110;
export const POP_UP_SEC = 0.08;
export const POP_DOWN_SEC = 0.16;
/** Line height of the preview, as libass spaces lines of this font (ascent + descent). */
export const CAPTION_LINE_HEIGHT = 1.21;
/**
 * The style's Encoding field. -1 makes libass find each line's base direction
 * from its first strong letter (FriBidi), so an Arabic or Hebrew phrase is laid
 * out right to left with its full stop on the left; Encoding 1 lays every line
 * out left to right and puts the stop on the wrong end (measured with real
 * ffmpeg in utils/__checks__/rtl-caption-burn.check.ts). Left-to-right text is
 * unchanged.
 */
export const ENCODING_AUTO_DIRECTION = -1;

export interface CaptionWordIn { start: number; end: number; text: string; speaker?: string }
/** A word in CLIP seconds, its text cleaned for showing. */
export interface CaptionWord { text: string; start: number; end: number; speaker?: string }
export interface CaptionCue {
  start: number; end: number;
  lines: CaptionWord[][];
  /** Below 1 when one line holds a word too long for the width: the phrase is drawn that much smaller. */
  scale: number;
}
/** When word `index` (counted across the lines) is the spoken one, CLIP seconds. */
export interface CaptionSpan { index: number; start: number; end: number }

export interface ShapeSize { width: number; height: number }
export interface CaptionZone { top: number; bottom: number; left: number; right: number }
export interface CaptionLayout {
  width: number; height: number; fontSize: number;
  /** Pixels from the left, right and bottom edges, clear of the platform's buttons. */
  marginL: number; marginR: number; marginV: number;
  /** Most characters on one line before it breaks. */
  lineChars: number;
}

const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const ENDS_SENTENCE = /[.!?…]["')\]]*$/;
const ENDS_CLAUSE = /[,;:]["')\]]*$/;
// Built at run time: the frontend compiles for ES2017, which has no Unicode property escapes in literals.
const EMOJI = new RegExp('[\\p{Extended_Pictographic}\\u{FE0F}\\u{200D}\\u{20E3}\\u{1F3FB}-\\u{1F3FF}\\u{E0020}-\\u{E007F}]', 'gu');

/** Text as shown: emojis out, braces made plain (they open ASS tags), one line. */
export function cleanCaptionText(text: string): string {
  return text.replace(EMOJI, '').replace(/[{]/g, '(').replace(/[}]/g, ')').replace(/\s+/g, ' ').trim();
}

/**
 * The words a clip shows, in clip seconds. A word belongs to the clip when its
 * middle is inside [startSec, endSec) (trims land on word edges, so this only
 * matters for a word cut in half), and its times are clamped to the clip.
 */
export function clipCaptionWords(words: ReadonlyArray<CaptionWordIn>, startSec: number, endSec: number): CaptionWord[] {
  const length = endSec - startSec;
  if (!(length > 0)) return [];
  const out: CaptionWord[] = [];
  for (const w of words) {
    const middle = (w.start + w.end) / 2;
    if (middle < startSec || middle >= endSec) continue;
    const text = cleanCaptionText(w.text);
    if (!text) continue;
    const start = round3(Math.max(0, w.start - startSec));
    const end = round3(Math.min(length, Math.max(w.end - startSec, start + 0.05)));
    out.push({ text, start, end, ...(w.speaker ? { speaker: w.speaker } : {}) });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Most characters per line and font size for each shape, as a share of the picture's width. */
const SHAPE_TEXT: Readonly<Record<string, { font: number; chars: number }>> = {
  '9:16': { font: 0.072, chars: 18 },
  '4:5': { font: 0.06, chars: 20 },
  '1:1': { font: 0.058, chars: 20 },
  '16:9': { font: 0.034, chars: 30 },
};

/**
 * Where captions sit in a shape: bottom centre, lifted above the platform's
 * buttons (`zone`, utils/platformFormats safeZoneFor) and kept inside its
 * side margins. A shape no platform covers keeps a small edge margin.
 */
export function captionLayout(aspect: string, size: ShapeSize, zone: CaptionZone | null): CaptionLayout {
  const text = SHAPE_TEXT[aspect] ?? SHAPE_TEXT['16:9'];
  const z = zone ?? { top: 0, bottom: 0.04, left: 0.04, right: 0.04 };
  return {
    width: size.width,
    height: size.height,
    fontSize: Math.round(size.width * text.font),
    marginL: Math.round(size.width * (z.left + 0.03)),
    marginR: Math.round(size.width * (z.right + 0.03)),
    marginV: Math.round(size.height * (z.bottom + 0.06)),
    lineChars: text.chars,
  };
}

const lineLength = (line: ReadonlyArray<CaptionWord>): number => line.reduce((n, w, i) => n + w.text.length + (i ? 1 : 0), 0);

/** Starts a new phrase before `w`: a pause, the end of a sentence, or another person talking. */
function phraseBreak(prev: CaptionWord, w: CaptionWord): boolean {
  if (w.start - prev.end >= PAUSE_SEC) return true;
  if (ENDS_SENTENCE.test(prev.text)) return true;
  return Boolean(w.speaker && prev.speaker && w.speaker !== prev.speaker);
}

/** Groups words into phrases of at most MAX_LINES lines of MAX_LINE_WORDS words and `lineChars` characters. */
function group(words: ReadonlyArray<CaptionWord>, lineChars: number): CaptionWord[][][] {
  const phrases: CaptionWord[][][] = [];
  let lines: CaptionWord[][] = [];
  let line: CaptionWord[] = [];
  const endLine = (): void => {
    if (line.length) lines.push(line);
    line = [];
    if (lines.length >= MAX_LINES) endPhrase();
  };
  const endPhrase = (): void => {
    if (line.length) lines.push(line);
    line = [];
    if (lines.length) phrases.push(lines);
    lines = [];
  };
  words.forEach((w, i) => {
    const prev = i > 0 ? words[i - 1] : null;
    if (prev && phraseBreak(prev, w)) endPhrase();
    else if (prev && line.length >= 2 && ENDS_CLAUSE.test(prev.text)) endLine();
    if (line.length >= MAX_LINE_WORDS || (line.length > 0 && lineLength(line) + 1 + w.text.length > lineChars)) endLine();
    line.push(w);
  });
  endPhrase();
  return phrases;
}

/** The phrases of a clip, timed: each starts on its first word and holds a moment after its last. */
export function chunkCaptions(words: ReadonlyArray<CaptionWord>, layout: Pick<CaptionLayout, 'lineChars'>, lengthSec: number): CaptionCue[] {
  const phrases = group(words, layout.lineChars);
  return phrases.map((lines, i) => {
    const first = lines[0][0];
    const lastLine = lines[lines.length - 1];
    const last = lastLine[lastLine.length - 1];
    const nextStart = i + 1 < phrases.length ? phrases[i + 1][0][0].start : lengthSec;
    let end = Math.max(last.end, Math.min(last.end + HOLD_SEC, nextStart));
    if (end - first.start < MIN_CUE_SEC) end = Math.max(end, Math.min(first.start + MIN_CUE_SEC, nextStart));
    end = Math.min(end, lengthSec);
    const longest = Math.max(...lines.map(lineLength));
    const scale = longest > layout.lineChars ? round3(layout.lineChars / longest) : 1;
    return { start: first.start, end: round3(Math.max(end, first.start + 0.01)), lines, scale };
  });
}

/** Words of a phrase in reading order. */
export const cueWords = (cue: CaptionCue): CaptionWord[] => cue.lines.flat();

/** Each word's turn: from its start (the phrase's start for the first) until the next word starts (the phrase's end for the last). */
export function cueSpans(cue: CaptionCue): CaptionSpan[] {
  const words = cueWords(cue);
  return words.map((w, i) => ({
    index: i,
    start: i === 0 ? cue.start : w.start,
    end: i + 1 < words.length ? Math.max(words[i + 1].start, w.start) : cue.end,
  }));
}

/** The phrase on screen at `t` (clip seconds), or null. */
export function cueAt(cues: ReadonlyArray<CaptionCue>, t: number): CaptionCue | null {
  for (const c of cues) if (t >= c.start && t < c.end) return c;
  return null;
}

/** The spoken word at `t` within a phrase, or -1 before it starts. */
export function activeWordAt(cue: CaptionCue, t: number): number {
  const spans = cueSpans(cue);
  for (const s of spans) if (t >= s.start && t < s.end) return s.index;
  return t >= cue.end ? spans.length - 1 : -1;
}

/** Bold pop: the spoken word's scale (percent) this long after its turn began; linear, as libass animates \t. */
export function popScale(elapsedSec: number): number {
  if (elapsedSec <= 0) return 100;
  if (elapsedSec < POP_UP_SEC) return 100 + (POP_PEAK - 100) * (elapsedSec / POP_UP_SEC);
  if (elapsedSec < POP_DOWN_SEC) return POP_PEAK + (POP_REST - POP_PEAK) * ((elapsedSec - POP_UP_SEC) / (POP_DOWN_SEC - POP_UP_SEC));
  return POP_REST;
}

/** Karaoke: how much of word `index` is filled at `t`, 0..1, on the same centisecond grid as the \kf tags. */
export function fillAt(cue: CaptionCue, index: number, t: number): number {
  const span = cueSpans(cue)[index];
  if (!span) return 0;
  const from = Math.round(span.start * 100) / 100;
  const to = Math.round(span.end * 100) / 100;
  if (t <= from) return 0;
  if (t >= to || to <= from) return 1;
  return (t - from) / (to - from);
}

/** '#rrggbb' as an ASS colour, &HAABBGGRR (alpha 00 is opaque). */
export function assColor(hex: string, alpha = 0): string {
  const h = hex.replace('#', '').padEnd(6, '0').slice(0, 6).toUpperCase();
  const a = Math.round(Math.min(255, Math.max(0, alpha))).toString(16).toUpperCase().padStart(2, '0');
  return `&H${a}${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`;
}

/** '#rrggbb' as an override tag colour, &HBBGGRR& (for the c tag). */
export const assTagColor = (hex: string): string => `${assColor(hex).replace('&H00', '&H')}&`;

/** H:MM:SS.cc */
export function assTime(sec: number): string {
  const cs = Math.max(0, Math.round(sec * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${h}:${two(m)}:${two(s)}.${two(c)}`;
}

/** Word text safe inside an ASS event: a backslash can never start a tag (\N, \h); braces are already plain. */
export function assEscape(text: string): string {
  return text.replace(/\\/g, '\\⁠').replace(/[{}]/g, '');
}

const shown = (w: CaptionWord, preset: ClipCaptionPreset): string => assEscape(preset.upper ? w.text.toUpperCase() : w.text);

function styleLine(preset: ClipCaptionPreset, layout: CaptionLayout): string {
  const karaoke = preset.motion === 'fill';
  const primary = assColor(karaoke ? preset.active : preset.text);
  const secondary = assColor(preset.text);
  const boxed = preset.box !== null;
  const outline = assColor(boxed ? (preset.box ?? '#000000') : preset.outline);
  const back = assColor('#000000', boxed ? 0 : 0x60);
  const border = boxed ? Math.round(layout.fontSize * 0.22) : round3(layout.fontSize * preset.stroke);
  const shadow = preset.shadow ? Math.max(1, Math.round(layout.fontSize * 0.05)) : 0;
  return [
    'Style: Cue', CAPTION_FONT, layout.fontSize, primary, secondary, outline, back, preset.bold ? -1 : 0, 0, 0, 0, 100, 100, 0, 0,
    boxed ? 3 : 1, border, shadow, 2, layout.marginL, layout.marginR, layout.marginV, ENCODING_AUTO_DIRECTION,
  ].join(',');
}

/** The text of one event: every word of the phrase, word `active` drawn as the spoken one. */
function eventText(cue: CaptionCue, preset: ClipCaptionPreset, active: number, layout: CaptionLayout): string {
  const lead = cue.scale < 1 ? `{\\fs${Math.round(layout.fontSize * cue.scale)}}` : '';
  const text = assTagColor(preset.text);
  const accent = assTagColor(preset.active);
  let n = 0;
  const lines = cue.lines.map((line) => line.map((w) => {
    const word = shown(w, preset);
    const on = n++ === active;
    if (!on) return word;
    if (preset.motion === 'bold') return `{\\b1}${word}{\\b0}`;
    if (preset.motion === 'color') return `{\\c${accent}}${word}{\\c${text}}`;
    const up = Math.round(POP_UP_SEC * 1000);
    const down = Math.round(POP_DOWN_SEC * 1000);
    return `{\\c${accent}\\fscx100\\fscy100\\t(0,${up},\\fscx${POP_PEAK}\\fscy${POP_PEAK})\\t(${up},${down},\\fscx${POP_REST}\\fscy${POP_REST})}${word}{\\c${text}\\fscx100\\fscy100}`;
  }).join(' '));
  return lead + lines.join('\\N');
}

/** One karaoke event: each word fills over its turn (\kf, centiseconds on a shared grid so turns never drift). */
function karaokeText(cue: CaptionCue, preset: ClipCaptionPreset, layout: CaptionLayout): string {
  const lead = cue.scale < 1 ? `{\\fs${Math.round(layout.fontSize * cue.scale)}}` : '';
  const spans = cueSpans(cue);
  let n = 0;
  const lines = cue.lines.map((line) => line.map((w) => {
    const s = spans[n++];
    const cs = Math.max(0, Math.round(s.end * 100) - Math.round(s.start * 100));
    return `{\\kf${cs}}${shown(w, preset)}`;
  }).join(' '));
  return lead + lines.join('\\N');
}

/**
 * The ASS file for one shape. PlayRes is the output size, so every number is
 * a pixel of the made file. Bold pop, Clean and Boxed write one event per
 * word turn (the phrase with that word drawn as spoken); Karaoke writes one
 * event per phrase with \kf fills.
 */
export function buildAss(cues: ReadonlyArray<CaptionCue>, preset: ClipCaptionPreset, layout: CaptionLayout): string {
  const events: string[] = [];
  for (const cue of cues) {
    if (preset.motion === 'fill') {
      events.push(`Dialogue: 0,${assTime(cue.start)},${assTime(cue.end)},Cue,,0,0,0,,${karaokeText(cue, preset, layout)}`);
      continue;
    }
    for (const span of cueSpans(cue)) {
      if (Math.round(span.end * 100) <= Math.round(span.start * 100)) continue;
      events.push(`Dialogue: 0,${assTime(span.start)},${assTime(span.end)},Cue,,0,0,0,,${eventText(cue, preset, span.index, layout)}`);
    }
  }
  return [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${layout.width}`, `PlayResY: ${layout.height}`,
    'WrapStyle: 2', 'ScaledBorderAndShadow: yes', 'YCbCr Matrix: TV.709', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    styleLine(preset, layout), '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events, '',
  ].join('\n');
}

/** Everything one shape needs, from the take's words: the cues (for the preview) and the layout. */
export function clipCaptionCues(
  words: ReadonlyArray<CaptionWordIn>, range: { startSec: number; endSec: number }, aspect: string, size: ShapeSize, zone: CaptionZone | null,
): { cues: CaptionCue[]; layout: CaptionLayout } {
  const layout = captionLayout(aspect, size, zone);
  const length = range.endSec - range.startSec;
  return { cues: chunkCaptions(clipCaptionWords(words, range.startSec, range.endSec), layout, length), layout };
}
