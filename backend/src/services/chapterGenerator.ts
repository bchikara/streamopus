import type { ITranscriptWord } from '../models/Transcript';
import { segmentChapters, type ChapterMark, type ChapterSkip } from './chapterDetectionService';
import { keyPhraseTitler, MAX_TITLE_CHARS, type ChapterTitler } from './chapterTitler';

/**
 * Chapters for a take: detection (chapterDetectionService) then titles
 * (chapterTitler), plus the rules a hand-edited list must keep. Pure, so it
 * runs the same in the queue, on demand and in checks.
 */

export type ChapterSource = 'auto' | 'mark' | 'manual';

export interface GeneratedChapter {
  startSec: number;
  title: string;
  source: ChapterSource;
}

export interface GeneratedChapters {
  chapters: GeneratedChapter[];
  skipped?: ChapterSkip;
}

/** What players need: YouTube wants chapters 10 s or longer, and nobody reads a list of hundreds. */
export const MIN_GAP_SEC = 10;
export const MAX_CHAPTERS = 100;
const SNAP_SEC = 1;

export async function generateChapters(
  words: ITranscriptWord[],
  durationSec: number,
  marks: ChapterMark[] = [],
  titler: ChapterTitler = keyPhraseTitler,
): Promise<GeneratedChapters> {
  const { segments, skipped } = segmentChapters(words, durationSec, marks);
  if (segments.length === 0) return { chapters: [], skipped };
  const titles = await titler.titles(segments);
  return {
    chapters: segments.map((s, i) => ({
      startSec: Number(s.startSec.toFixed(3)),
      title: (titles[i] ?? '').trim() || `Part ${i + 1}`,
      source: s.source === 'mark' ? 'mark' : 'auto',
    })),
  };
}

/**
 * Move a time onto the start of the nearest word within a second, so a chapter never opens mid-word.
 * Only word starts inside [lo, hi] count: a chapter's neighbours pass these so the snap never moves it
 * under the 10 s gap the list must keep (else a start typed exactly 10 s after the last one was refused).
 */
export function snapToWordStart(sec: number, words: ITranscriptWord[], lo = -Infinity, hi = Infinity): number {
  let best = sec;
  let bestGap = SNAP_SEC;
  for (const w of words) {
    if (w.start > sec + SNAP_SEC) break;
    const gap = Math.abs(w.start - sec);
    if (gap <= bestGap && w.start >= lo && w.start <= hi) { best = w.start; bestGap = gap; }
  }
  return best;
}

export interface ChapterEdit { id?: string; startSec: number; title: string }
export type EditCheck = { ok: true; chapters: ChapterEdit[] } | { ok: false; message: string };

function readEdit(raw: unknown): ChapterEdit | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { id?: unknown; start?: unknown; title?: unknown };
  if (typeof r.start !== 'number' || !Number.isFinite(r.start) || r.start < 0) return null;
  if (typeof r.title !== 'string') return null;
  const title = r.title.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE_CHARS);
  if (!title) return null;
  return { ...(typeof r.id === 'string' ? { id: r.id } : {}), startSec: r.start, title };
}

/**
 * Check a list the user edited: every chapter has a name and a time inside
 * the take, the first starts at 0:00, and starts are at least 10 s apart
 * (what YouTube accepts). Returned in time order, snapped to word starts.
 * A start snaps only to a word start that keeps the 10 s gap to the chapter
 * before it (as placed) and after it (as asked), or stays as typed when no
 * word in reach does, so a list that keeps the rules is never refused because
 * of the snap (two chapters typed exactly 10 s apart stay 10 s apart).
 */
export function checkChapterEdits(input: unknown, durationSec: number, words: ITranscriptWord[] = []): EditCheck {
  if (!Array.isArray(input)) return { ok: false, message: 'Send the chapters as a list.' };
  if (input.length > MAX_CHAPTERS) return { ok: false, message: `A take can have up to ${MAX_CHAPTERS} chapters.` };
  const read = input.map(readEdit);
  if (read.some((c) => c === null)) return { ok: false, message: 'Every chapter needs a name and a time.' };
  const asked = [...(read as ChapterEdit[])].sort((a, b) => a.startSec - b.startSec);
  // Players only show chapters when the first is at 0:00; keep that true rather than refuse.
  // The others snap to a word start that keeps the gap to the chapter before (as placed) and after (as asked).
  const chapters: ChapterEdit[] = [];
  asked.forEach((c, i) => {
    if (i === 0) { chapters.push({ ...c, startSec: 0 }); return; }
    const lo = chapters[i - 1].startSec + MIN_GAP_SEC;
    const hi = i + 1 < asked.length ? asked[i + 1].startSec - MIN_GAP_SEC : Infinity;
    chapters.push({ ...c, startSec: Number(snapToWordStart(c.startSec, words, lo, hi).toFixed(3)) });
  });
  if (chapters.length === 0) return { ok: true, chapters };
  if (durationSec > 0 && asked[asked.length - 1].startSec >= durationSec) return { ok: false, message: 'A chapter starts after the take ends.' };
  for (let i = 1; i < chapters.length; i++) {
    if (chapters[i].startSec - chapters[i - 1].startSec < MIN_GAP_SEC) return { ok: false, message: `Chapters need at least ${MIN_GAP_SEC} seconds between them.` };
  }
  return { ok: true, chapters };
}
