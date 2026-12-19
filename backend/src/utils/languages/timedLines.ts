/**
 * Timed lines for translations (ai-more-languages): the spoken words grouped
 * into short lines with their times, each line translated, so a translation
 * can be read line by line, fixed line by line before a dub is made from it,
 * and written as SRT/VTT captions in its own language. Pure; the translator
 * is passed in.
 */

export interface TimedWord { start: number; end: number; text: string; speaker?: string }
export interface TimedLine { start: number; end: number; source: string; text: string; speaker?: string; edited?: boolean }

/** A silence this long, a sentence end, a new speaker, 14 words or 7 seconds starts a new line. */
const GAP_SEC = 0.8;
const MAX_WORDS = 14;
const MAX_SEC = 7;
const SENTENCE_END = /[.!?。！？…]["')\]]*$/;
/** Scripts written without spaces between words. */
const NO_SPACES = new Set(['zh', 'zh-TW', 'ja', 'th', 'yue', 'lo', 'km', 'my', 'bo']);

export const joinerFor = (language: string | undefined): string => (language && NO_SPACES.has(language) ? '' : ' ');

export function linesOfWords(words: ReadonlyArray<TimedWord>, language?: string): TimedLine[] {
  const joiner = joinerFor(language);
  const lines: TimedLine[] = [];
  let cur: TimedWord[] = [];
  const flush = (): void => {
    if (!cur.length) return;
    const text = cur.map((w) => w.text.trim()).filter(Boolean).join(joiner).trim();
    if (text) lines.push({ start: cur[0].start, end: cur[cur.length - 1].end, source: text, text: '', ...(cur[0].speaker ? { speaker: cur[0].speaker } : {}) });
    cur = [];
  };
  for (const w of words) {
    const prev = cur[cur.length - 1];
    if (prev && (w.start - prev.end >= GAP_SEC || (w.speaker ?? '') !== (prev.speaker ?? '')
      || (SENTENCE_END.test(prev.text) && cur.length >= 3) || cur.length >= MAX_WORDS || w.end - cur[0].start > MAX_SEC)) flush();
    cur.push(w);
  }
  flush();
  return lines;
}

/** Lines per request, and characters, well under every provider's limit of one piece (so nothing is re-cut). */
export const BATCH_LINES = 40;
export const BATCH_CHARS = 3500;

export function batchesOf(lines: ReadonlyArray<string>): string[][] {
  const out: string[][] = [];
  let cur: string[] = [];
  let size = 0;
  for (const l of lines) {
    if (cur.length && (cur.length >= BATCH_LINES || size + l.length + 1 > BATCH_CHARS)) { out.push(cur); cur = []; size = 0; }
    cur.push(l);
    size += l.length + 1;
  }
  if (cur.length) out.push(cur);
  return out;
}

const oneLine = (s: string): string => s.replace(/\s*\n\s*/g, ' ').trim();

/**
 * Translates each line, keeping the line count: a batch goes as one text with
 * a line break between lines; when the answer has a different number of lines
 * the batch is halved and tried again, down to one line a request.
 */
export async function translateLines(sources: ReadonlyArray<string>, translate: (text: string) => Promise<string>): Promise<string[]> {
  const run = async (batch: string[]): Promise<string[]> => {
    if (batch.length === 1) return [oneLine(await translate(oneLine(batch[0])))];
    const parts = (await translate(batch.map(oneLine).join('\n'))).split(/\r?\n/).map((p) => p.trim()).filter((p) => p.length > 0);
    if (parts.length === batch.length) return parts;
    const half = Math.ceil(batch.length / 2);
    return [...(await run(batch.slice(0, half))), ...(await run(batch.slice(half)))];
  };
  const out: string[] = [];
  for (const batch of batchesOf(sources)) out.push(...(await run(batch)));
  return out;
}

export const fullTextOf = (lines: ReadonlyArray<Pick<TimedLine, 'text'>>, language?: string): string =>
  lines.map((l) => l.text.trim()).filter(Boolean).join(joinerFor(language));

/** A creator's fix to one line: one line of plain text, no control characters, at most 1000 characters; null when empty or not text. */
export function cleanLineText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = Array.from(raw).map((ch) => { const n = ch.charCodeAt(0); return n < 32 || n === 127 ? ' ' : ch; }).join('').replace(/\s+/g, ' ').trim();
  return text && text.length <= 1000 ? text : null;
}
