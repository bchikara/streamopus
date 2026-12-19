/**
 * Caption files from timed cues: SubRip (SRT) and WebVTT, a part of the edit
 * cut out of a cue list, the checks a cue list from the editor must pass, and
 * the language tag of an MP4 subtitle track. The editor makes the cues (its
 * caption engine, frontend/lib/edit/captions.ts) and sends them with the
 * export; the export writes these files next to the video and into it
 * (services/export/renderExtras.ts addSubtitles). Pure and dependency-free.
 * Twin: frontend/lib/edit/subtitleFile.ts is the same code below this header
 * (checked by services/export/__checks__/export-subtitles.check.ts).
 */

/** One cue of a file: EDITED seconds, its lines joined by '\n', and who says it when speaker names are wanted. */
export interface FileCue { start: number; end: number; text: string; speaker?: string }

/** At most this many cues a file (about 10 hours of speech); more is refused. */
export const MAX_FILE_CUES = 12000;
/** At most this many characters a cue; a cue is two short lines, so anything longer is not a caption. */
export const MAX_CUE_CHARS = 400;
export const MAX_SPEAKER_CHARS = 80;

/** 01:02:03,045 (SRT, `,`) or 01:02:03.045 (VTT, `.`): hours always two digits, milliseconds rounded. */
export function stamp(sec: number, sep: ',' | '.'): string {
  const ms = Math.max(0, Math.round(sec * 1000));
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor((ms % 3600000) / 60000))}:${p(Math.floor((ms % 60000) / 1000))}${sep}${p(ms % 1000, 3)}`;
}

/** A blank line ends a cue in both formats, so a cue's own text never holds one. */
const tidy = (text: string) => text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean).join('\n');

const RTL_LETTER = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const LTR_LETTER = /[A-Za-z\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF\u0900-\u0DFF\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/;
/** RIGHT-TO-LEFT EMBEDDING ... POP DIRECTIONAL FORMATTING. */
export const RLE = '\u202B';
export const PDF = '\u202C';

/**
 * A line whose first letter is right-to-left (Arabic, Hebrew, Persian, Urdu...) wrapped in RLE ... PDF.
 * Many players (VLC, YouTube's SRT import, TVs) lay every caption line out left to right, which moves a
 * sentence's full stop or question mark to the wrong end; the embedding makes them lay it out right to
 * left. Left-to-right lines are left as they are. Applied when a file is written, never stored.
 */
export function bidiLine(line: string): string {
  if (line.startsWith(RLE)) return line;
  for (const ch of line) {
    if (RTL_LETTER.test(ch)) return `${RLE}${line}${PDF}`;
    if (LTR_LETTER.test(ch)) return line;
  }
  return line;
}

const bidiText = (text: string): string => text.split('\n').map(bidiLine).join('\n');

/**
 * SubRip: numbered from 1, `start --> end`, the text, a blank line between cues. With speaker names, the
 * first line of a cue gets "Name: " where the speaker changes (Rev's and Descript's style), so a cue by
 * the same person as the one before stays as short as it was laid out.
 */
export function srtOf(cues: ReadonlyArray<FileCue>): string {
  let before: string | undefined;
  return cues.map((c, i) => {
    const name = c.speaker && c.speaker !== before ? `${c.speaker}: ` : '';
    before = c.speaker;
    return `${i + 1}\n${stamp(c.start, ',')} --> ${stamp(c.end, ',')}\n${bidiText(`${name}${tidy(c.text)}`)}\n`;
  }).join('\n');
}

const escapeVtt = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * WebVTT: the header, numbered cue ids, `start --> end`, the text with &, < and > escaped (so "-->" in
 * speech can never end a cue early). Speaker names go in a voice span, `<v Name>`, which players use for
 * styling and screen readers announce, without adding to the line's length on screen.
 */
export function vttOf(cues: ReadonlyArray<FileCue>): string {
  const body = cues.map((c, i) => {
    const voice = c.speaker ? `<v ${escapeVtt(c.speaker).replace(/[\n\t]/g, ' ')}>` : '';
    return `${i + 1}\n${stamp(c.start, '.')} --> ${stamp(c.end, '.')}\n${voice}${bidiText(escapeVtt(tidy(c.text)))}\n`;
  }).join('\n');
  return `WEBVTT\n\n${body}`;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** The cues showing in [from, to) EDITED seconds, moved so `from` is 0 and cut at both ends; cues left shorter than a millisecond are dropped. */
export function windowCues(cues: ReadonlyArray<FileCue>, from: number, to: number): FileCue[] {
  const out: FileCue[] = [];
  for (const c of cues) {
    const start = round3(Math.max(c.start, from) - from);
    const end = round3(Math.min(c.end, to) - from);
    if (end - start >= 0.001) out.push({ ...c, start, end });
  }
  return out;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** Without control characters (a line break is kept). */
const printable = (s: string) => Array.from(s).filter((ch) => { const n = ch.charCodeAt(0); return n === 10 || (n >= 32 && n !== 127); }).join('');

/**
 * A cue list as received (JSON from the editor), cleaned: times rounded to the millisecond, sorted by
 * start, control characters removed, empty cues dropped. Or the reason, in words for the person, that it
 * cannot be used.
 */
export function cleanCues(raw: unknown): FileCue[] | string {
  const again = 'The captions could not be read. Close the export and try again.';
  if (!Array.isArray(raw)) return again;
  if (raw.length > MAX_FILE_CUES) return 'This edit has too many captions for one file.';
  const out: FileCue[] = [];
  for (const item of raw as unknown[]) {
    if (!item || typeof item !== 'object') return again;
    const c = item as Record<string, unknown>;
    if (!finite(c.start) || !finite(c.end) || typeof c.text !== 'string' || (c.speaker !== undefined && typeof c.speaker !== 'string')) return again;
    const start = round3(Math.max(0, c.start));
    const end = round3(c.end);
    const text = tidy(printable(c.text));
    if (text.length > MAX_CUE_CHARS || (typeof c.speaker === 'string' && c.speaker.length > MAX_SPEAKER_CHARS)) return again;
    if (!text || end - start < 0.001) continue;
    const speaker = typeof c.speaker === 'string' ? printable(c.speaker).trim() : '';
    out.push({ start, end, text, ...(speaker ? { speaker } : {}) });
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}

const ISO3: Record<string, string> = {
  en: 'eng', es: 'spa', fr: 'fra', de: 'deu', it: 'ita', pt: 'por', nl: 'nld', hi: 'hin', ar: 'ara', ru: 'rus',
  ja: 'jpn', ko: 'kor', zh: 'zho', pl: 'pol', tr: 'tur', sv: 'swe', da: 'dan', no: 'nor', fi: 'fin', uk: 'ukr',
  he: 'heb', fa: 'fas', ur: 'urd', el: 'ell', cs: 'ces', ro: 'ron', hu: 'hun', id: 'ind', ms: 'msa', vi: 'vie',
  th: 'tha', bn: 'ben', ta: 'tam', te: 'tel', mr: 'mar', gu: 'guj', kn: 'kan', ml: 'mal', pa: 'pan', bg: 'bul',
  hr: 'hrv', sr: 'srp', sk: 'slk', sl: 'slv', lt: 'lit', lv: 'lav', et: 'est', ca: 'cat', tl: 'tgl', sw: 'swa',
};

/** The ISO 639-2 code an MP4 subtitle track is tagged with (players list the track by it); 'und' when not known. */
export function trackLanguage(code: string | undefined): string {
  const c = (code ?? '').toLowerCase().split(/[-_]/)[0];
  if (/^[a-z]{3}$/.test(c)) return c;
  return ISO3[c] ?? 'und';
}
