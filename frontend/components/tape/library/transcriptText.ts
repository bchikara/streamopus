/**
 * Turning a take's timed words into readable lines and plain text for
 * copying. Caption and transcript files are made by lib/edit/captionFiles.ts
 * (TakeDownloads.tsx), the same rules as the editor's.
 */

export interface Word { start: number; end: number; text: string; speaker?: string; speakerId?: string }
/** `from`..`to`: the line's first and last word in the words it was made from. */
export interface Line { start: number; end: number; text: string; speaker?: string; from: number; to: number }

const PAUSE_SEC = 1.2;
const MAX_WORDS = 40;

/** A new line after a pause, or after a sentence ends once the line is long enough. */
export function toLines(words: Word[]): Line[] {
  const lines: Line[] = [];
  let cur: Word[] = [];
  let first = 0;
  const flush = (next: number) => {
    if (cur.length) lines.push({ start: cur[0].start, end: cur[cur.length - 1].end, speaker: cur[0].speaker, from: first, to: next - 1, text: cur.map((w) => w.text.trim()).join(' ').replace(/\s+([,.!?;:])/g, '$1') });
    cur = [];
    first = next;
  };
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const prev = cur[cur.length - 1];
    // A new line whenever someone else starts talking.
    if (prev && (w.speaker !== prev.speaker || w.start - prev.end > PAUSE_SEC || (cur.length >= 12 && /[.!?]$/.test(prev.text.trim())) || cur.length >= MAX_WORDS)) flush(i);
    cur.push(w);
  }
  flush(words.length);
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

/** Hands a file to the browser: text (saved as UTF-8) or bytes (a .docx). */
export function download(name: string, body: string | Uint8Array, type = 'text/plain'): void {
  const url = URL.createObjectURL(new Blob([body as BlobPart], { type: typeof body === 'string' ? `${type};charset=utf-8` : type }));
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
