/**
 * Turning a take's timed words into readable lines, and into the two files
 * people download: plain text for reading and repurposing, SRT subtitles for
 * players (Riverside offers the same pair, TXT and SRT).
 */

export interface Word { start: number; end: number; text: string; speaker?: string }
export interface Line { start: number; end: number; text: string; speaker?: string }

const PAUSE_SEC = 1.2;
const MAX_WORDS = 40;

/** A new line after a pause, or after a sentence ends once the line is long enough. */
export function toLines(words: Word[]): Line[] {
  const lines: Line[] = [];
  let cur: Word[] = [];
  const flush = () => {
    if (!cur.length) return;
    lines.push({ start: cur[0].start, end: cur[cur.length - 1].end, speaker: cur[0].speaker, text: cur.map((w) => w.text.trim()).join(' ').replace(/\s+([,.!?;:])/g, '$1') });
    cur = [];
  };
  for (const w of words) {
    const prev = cur[cur.length - 1];
    // A new line whenever someone else starts talking.
    if (prev && (w.speaker !== prev.speaker || w.start - prev.end > PAUSE_SEC || (cur.length >= 12 && /[.!?]$/.test(prev.text.trim())) || cur.length >= MAX_WORDS)) flush();
    cur.push(w);
  }
  flush();
  return lines;
}

export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export function toText(lines: Line[]): string {
  return lines.map((l) => `[${clock(l.start)}] ${l.speaker ? `${l.speaker}: ` : ''}${l.text}`).join('\n\n');
}

function srtTime(sec: number): string {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(h)}:${p(m)}:${p(s)},${p(ms % 1000, 3)}`;
}

/** Subtitles: short cues (about two lines on screen), never longer than the words they hold. */
export function toSrt(words: Word[]): string {
  const cues: Line[] = [];
  let cur: Word[] = [];
  const flush = () => { if (cur.length) cues.push({ start: cur[0].start, end: cur[cur.length - 1].end, text: `${cur[0].speaker ? `${cur[0].speaker}: ` : ''}${cur.map((w) => w.text.trim()).join(' ')}` }); cur = []; };
  for (const w of words) {
    const prev = cur[cur.length - 1];
    const chars = cur.reduce((n, x) => n + x.text.length + 1, 0);
    if (prev && (w.speaker !== prev.speaker || w.start - prev.end > PAUSE_SEC || chars + w.text.length > 84 || w.end - cur[0].start > 6)) flush();
    cur.push(w);
  }
  flush();
  return cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}`).join('\n\n') + '\n';
}

export function download(name: string, body: string, type = 'text/plain'): void {
  const url = URL.createObjectURL(new Blob([body], { type: `${type};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Languages the translation service handles well, by code. */
export const LANGUAGES: Array<[string, string]> = [
  ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'], ['pt', 'Portuguese'], ['nl', 'Dutch'],
  ['hi', 'Hindi'], ['ar', 'Arabic'], ['ru', 'Russian'], ['ja', 'Japanese'], ['ko', 'Korean'], ['zh', 'Chinese'], ['en', 'English'],
];

export const languageName = (code: string) => LANGUAGES.find(([c]) => c === code)?.[1] ?? code.toUpperCase();
