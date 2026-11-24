/**
 * Caption and transcript files of an edit (and of a raw take in the Library).
 * Captions come from the caption engine itself (captions.ts buildCues), so a
 * file follows the edit exactly as the burned-in captions do: cuts, reordered
 * clips, speed, freeze frames and added sources, with the person's splits,
 * joins, line breaks, hidden words and word fixes. Pure.
 * Checked by lib/edit/__checks__/caption-files.check.mjs.
 *
 * Research (2026-11, docs/editor/EDITOR_GAPS_RESEARCH.md 2.9):
 * - Line length: Netflix and BBC timed-text guides, and YouTube's own
 *   automatic captions, hold a subtitle to 42 characters a line and 2 lines;
 *   Rev and Descript export SRT at those limits by default. A styled burned-in
 *   look (one word at a time, 18 characters for vertical video) makes a bad
 *   sidecar file, so files default to the standard and offer "as on the
 *   video" for people who want the two to match cue for cue.
 * - The top complaints about exported captions are drift after edits (Premiere
 *   and CapCut users re-sync by hand after a cut), lost line breaks, and
 *   missing speaker names (Otter and Rev label every turn; Descript and
 *   Riverside offer speaker names as an option). Here timing is the engine's,
 *   line breaks are the engine's, and speaker names are a choice.
 * - Transcripts: Descript, Otter and Rev export TXT and DOCX, each turn as
 *   "Name  00:05" then the words; timestamps can be turned off; Descript puts
 *   chapters (its "markers") in as headings.
 */

import { resolveLook, type CaptionLook, type EditCaptions, type CaptionFormat } from './captionLook';
import { buildCues, joiner, type CaptionClipIn, type CaptionWordIn, type Cue } from './captions';

export type FileLayout = 'standard' | 'video';
/** The subtitle standard: characters a line and lines a cue. */
export const STANDARD_CHARS = 42;
export const STANDARD_LINES = 2;
/** A new paragraph in a transcript after this much silence, or once it holds this many words and a sentence ends. */
export const PARA_PAUSE_SEC = 2;
export const PARA_MAX_WORDS = 120;

export interface CaptionEdit { clips: ReadonlyArray<CaptionClipIn>; captions: EditCaptions; format: CaptionFormat }

/** The standard look for files: two lines of 42, no word limit, the words as said. Everything else (fixes, hidden words) stays. */
export function standardCaptions(captions: EditCaptions): EditCaptions {
  const look: CaptionLook = { ...resolveLook(captions), lines: STANDARD_LINES, maxChars: STANDARD_CHARS, maxWords: 0, case: 'as-is' };
  return { ...captions, look };
}

/** The edit's cues for a file: as burned into the video, or at the subtitle standard. */
export function editFileCues(words: ReadonlyArray<CaptionWordIn>, edit: CaptionEdit, layout: FileLayout): Cue[] {
  if (layout === 'video') return buildCues(words, edit.clips, edit.captions, edit.format);
  return buildCues(words, edit.clips, standardCaptions(edit.captions), edit.format, STANDARD_CHARS);
}

/** A raw take's cues at the subtitle standard (the Library): the whole take, nothing hidden. */
export function takeFileCues(words: ReadonlyArray<CaptionWordIn>): Cue[] {
  const end = words.reduce((m, w) => Math.max(m, w.end, w.start), 0) + 1;
  return buildCues(words, [{ start: 0, end }], standardCaptions({ on: true, style: 'clean' }), 'landscape', STANDARD_CHARS);
}

export interface Paragraph { start: number; speaker?: string; text: string }
export interface FileChapter { start: number; title: string }
export type Block = { kind: 'chapter'; title: string; start: number } | { kind: 'para'; start: number; speaker?: string; text: string; label: boolean };
export interface TranscriptDoc { title: string; blocks: Block[]; timestamps: boolean; long: boolean }

const SENTENCE = /[.?!…。？！]["'”’)\]]*$/u;

/**
 * Paragraphs of what is said, from cues (EDITED or take seconds): a new one when the speaker changes,
 * after PARA_PAUSE_SEC of silence, at a chapter's start, or once it is PARA_MAX_WORDS long and a
 * sentence ends. `names` maps speaker labels to names.
 */
export function paragraphsOf(cues: ReadonlyArray<Cue>, chapters: ReadonlyArray<FileChapter> = [], names?: Readonly<Record<string, string>>): Paragraph[] {
  const out: Paragraph[] = [];
  const starts = chapters.map((c) => c.start).sort((a, b) => a - b);
  let cur: { start: number; speaker?: string; words: string[]; end: number } | null = null;
  const flush = () => { if (cur) out.push({ start: cur.start, ...(cur.speaker ? { speaker: names?.[cur.speaker] ?? cur.speaker } : {}), text: joinWords(cur.words) }); cur = null; };
  for (const c of cues) {
    const words = c.lines.flatMap((l) => l.words.map((w) => w.raw));
    const last = cur?.words[cur.words.length - 1] ?? '';
    const chapterHere = cur !== null && starts.some((s) => s > cur!.start + 0.0005 && s <= c.start + 0.0005);
    if (!cur || c.speaker !== cur.speaker || c.start - cur.end >= PARA_PAUSE_SEC || chapterHere || (cur.words.length >= PARA_MAX_WORDS && SENTENCE.test(last))) {
      flush();
      cur = { start: c.start, ...(c.speaker ? { speaker: c.speaker } : {}), words: [], end: c.end };
    }
    cur!.words.push(...words);
    cur!.end = c.lines[c.lines.length - 1].words.slice(-1)[0]?.end ?? c.end;
  }
  flush();
  return out;
}

const joinWords = (words: string[]) => words.reduce((s, w, i) => (i === 0 ? w : s + joiner(words[i - 1], w) + w), '');

/**
 * The transcript as blocks: chapter headings where chapters start (a chapter with nothing said in it is
 * still listed), and each paragraph with its speaker label shown when the speaker changes or when
 * timestamps are on (every paragraph then carries its time).
 */
export function transcriptDoc(title: string, paragraphs: ReadonlyArray<Paragraph>, chapters: ReadonlyArray<FileChapter>, timestamps: boolean): TranscriptDoc {
  const blocks: Block[] = [];
  const sorted = [...chapters].sort((a, b) => a.start - b.start);
  let k = 0;
  let speaker: string | undefined;
  for (const p of paragraphs) {
    while (k < sorted.length && sorted[k].start <= p.start + 0.0005) { blocks.push({ kind: 'chapter', title: sorted[k].title, start: sorted[k].start }); k++; speaker = undefined; }
    blocks.push({ kind: 'para', start: p.start, ...(p.speaker ? { speaker: p.speaker } : {}), text: p.text, label: timestamps || (Boolean(p.speaker) && p.speaker !== speaker) });
    speaker = p.speaker;
  }
  for (; k < sorted.length; k++) blocks.push({ kind: 'chapter', title: sorted[k].title, start: sorted[k].start });
  const end = Math.max(0, ...paragraphs.map((p) => p.start), ...sorted.map((c) => c.start));
  return { title: title.trim() || 'Transcript', blocks, timestamps, long: end >= 3600 };
}

/** 01:05 under an hour, 1:01:05 from an hour on (the whole file uses one form). */
export function timeOf(sec: number, long: boolean): string {
  const s = Math.max(0, Math.floor(sec + 0.0005));
  const p = (n: number) => String(n).padStart(2, '0');
  return long ? `${Math.floor(s / 3600)}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}` : `${p(Math.floor(s / 60))}:${p(s % 60)}`;
}

/** "Ana  [00:05]", "Ana", "[00:05]" or '' for a paragraph's label line. */
export function labelOf(b: Extract<Block, { kind: 'para' }>, doc: TranscriptDoc): string {
  if (!b.label) return '';
  const time = doc.timestamps ? `[${timeOf(b.start, doc.long)}]` : '';
  return [b.speaker ?? '', time].filter(Boolean).join('  ');
}

/** Plain text: the title, chapter titles underlined, each paragraph under its label, blank lines between. */
export function transcriptTxt(doc: TranscriptDoc): string {
  const parts: string[] = [doc.title];
  for (const b of doc.blocks) {
    if (b.kind === 'chapter') {
      const head = doc.timestamps ? `${b.title} [${timeOf(b.start, doc.long)}]` : b.title;
      parts.push(`${head}\n${'-'.repeat(Math.max(3, Array.from(head).length))}`);
    } else {
      const label = labelOf(b, doc);
      parts.push(label ? `${label}\n${b.text}` : b.text);
    }
  }
  return `${parts.join('\n\n')}\n`;
}

const md = (s: string) => s.replace(/([\\`*_[\]<>#|])/g, '\\$1');

/** Markdown: the title as `#`, chapters as `##`, speakers in bold with the time after them. */
export function transcriptMd(doc: TranscriptDoc): string {
  const parts: string[] = [`# ${md(doc.title)}`];
  for (const b of doc.blocks) {
    if (b.kind === 'chapter') { parts.push(`## ${md(b.title)}${doc.timestamps ? ` (${timeOf(b.start, doc.long)})` : ''}`); continue; }
    const label = b.label ? [b.speaker ? `**${md(b.speaker)}**` : '', doc.timestamps ? `[${timeOf(b.start, doc.long)}]` : ''].filter(Boolean).join(' ') : '';
    parts.push(label ? `${label}  \n${md(b.text)}` : md(b.text));
  }
  return `${parts.join('\n\n')}\n`;
}

/** A file name from a title: no characters file systems refuse, at most 80 long. */
export const fileBase = (name: string, fallback = 'captions') => (Array.from(name).filter((ch) => ch.charCodeAt(0) >= 32).join('').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || fallback).slice(0, 80);
