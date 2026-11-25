/**
 * Chapters seen from an edit: the take's chapters (ChapterSet, one list per
 * recording, GET/PUT /api/recordings/:id/chapters) mapped through the edit's
 * cuts into EDITED time, the rules for changing them from the timeline, and
 * YouTube's rules for a chapter list.
 *
 * Where they are stored (decision): chapters stay where they live today, one
 * list per take. An edit shows the chapters of every take and file it plays
 * from, placed through its cuts and order, and a change made on the timeline
 * is written back to the take that moment belongs to. Reasons: the Library,
 * every edit of the take and export read one list, so a renamed chapter is
 * never renamed in one place only; a chapter is about the content (where a
 * topic starts), and the content is the take; and an edit that cuts a chapter
 * away has not deleted it, it is just not in this cut. The cost is that a
 * chapter change is not part of the edit's undo; the editor says so.
 *
 * Placement: a chapter runs from its start to the next chapter of its take.
 * In the edit it begins at the first kept moment of that stretch (so cutting
 * the first seconds of a chapter does not lose it); a chapter with nothing of
 * its stretch kept is not in this edit.
 * Checked by lib/edit/__checks__/timeline-workflow.check.mjs.
 */

import { rangeAt, round3, spans, SOURCE_STRIDE, type EditDoc } from './doc';

/** One chapter of a take as the server keeps it: `start` in seconds of that take. */
export interface TakeChapter { id: string; start: number; title: string }
/** One take's (or added file's) list, with where it sits on the source axis (0 for the edit's own take). */
export interface ChapterList { recordingId: string; at: number; chapters: TakeChapter[] }
/** A chapter in the edit: `edited` is where it begins in the result. */
export interface EditChapter { key: string; recordingId: string; id: string; title: string; start: number; edited: number }

/** The closest two chapters of a take may start (YouTube's rule, and the server's). */
export const CHAPTER_GAP_SEC = 10;
export const YT_MIN_CHAPTERS = 3;
export const YT_MIN_LENGTH_SEC = 10;

/** Where a chapter whose stretch is [from, to) of the source axis begins in the edit, or null. */
function firstKept(doc: EditDoc, from: number, to: number): number | null {
  let best: number | null = null;
  for (const s of spans(doc)) {
    const a = Math.max(from, s.clip.start);
    const b = Math.min(to, s.clip.end);
    if (b - a < 0.0005) continue;
    const at = round3(s.from + (a - s.clip.start));
    if (best === null || at < best) best = at;
  }
  return best;
}

/** Every chapter of every list placed in the edit, in edit order; `hidden` counts the ones cut away. */
export function chaptersInEdit(doc: EditDoc, lists: ReadonlyArray<ChapterList>): { shown: EditChapter[]; hidden: number } {
  const shown: EditChapter[] = [];
  let hidden = 0;
  for (const list of lists) {
    const sorted = [...list.chapters].sort((a, b) => a.start - b.start);
    sorted.forEach((c, i) => {
      const from = list.at + c.start;
      const to = i + 1 < sorted.length ? list.at + sorted[i + 1].start : list.at + SOURCE_STRIDE;
      const edited = firstKept(doc, from, to);
      if (edited === null) { hidden++; return; }
      shown.push({ key: `${list.recordingId}:${c.id}`, recordingId: list.recordingId, id: c.id, title: c.title, start: c.start, edited });
    });
  }
  shown.sort((a, b) => a.edited - b.edited);
  return { shown, hidden };
}

/** The take a moment of the edit shows, and the seconds into it. `mainId` is the edit's own take. */
export function takeMoment(doc: EditDoc, duration: number, mainId: string, edited: number): { recordingId: string; start: number } | null {
  const s = spans(doc).find((x) => edited >= x.from - 0.0005 && edited < x.to - 0.0005) ?? spans(doc).at(-1);
  if (!s) return null;
  const source = Math.min(s.clip.end, s.clip.start + Math.max(0, edited - s.from));
  const range = rangeAt(doc, duration, source);
  return { recordingId: range.id ?? mainId, start: round3(source - range.at) };
}

export type ListChange = { ok: true; chapters: TakeChapter[]; note?: string } | { ok: false; message: string };

/**
 * A take's list after a change, checked the way the server checks it (first chapter at the start of
 * the take, 10 s between chapters), so the editor can refuse with a plain reason before saving.
 */
export function checkTakeList(chapters: ReadonlyArray<TakeChapter>): ListChange {
  const sorted = [...chapters].sort((a, b) => a.start - b.start);
  if (sorted.some((c) => !c.title.trim())) return { ok: false, message: 'Every chapter needs a name.' };
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i].start - (i === 1 ? 0 : sorted[i - 1].start);
    if (gap < CHAPTER_GAP_SEC) return { ok: false, message: `"${sorted[i].title}" is too close to "${sorted[i - 1].title}". Chapters need ${CHAPTER_GAP_SEC} seconds between them.` };
  }
  let note: string | undefined;
  if (sorted.length && sorted[0].start > 0.0005) {
    note = `"${sorted[0].title}" is now the take's first chapter, so it starts at the beginning of the take.`;
    sorted[0] = { ...sorted[0], start: 0 };
  }
  return { ok: true, chapters: sorted, ...(note ? { note } : {}) };
}

export const NEW_CHAPTER_ID = '';

export function addToList(chapters: ReadonlyArray<TakeChapter>, start: number, title: string): ListChange {
  return checkTakeList([...chapters, { id: NEW_CHAPTER_ID, start: round3(start), title: title.trim().slice(0, 100) }]);
}
export function renameInList(chapters: ReadonlyArray<TakeChapter>, id: string, title: string): ListChange {
  const clean = title.replace(/\s+/g, ' ').trim().slice(0, 100);
  if (!clean) return { ok: false, message: 'A chapter needs a name.' };
  return checkTakeList(chapters.map((c) => (c.id === id ? { ...c, title: clean } : c)));
}
export function moveInList(chapters: ReadonlyArray<TakeChapter>, id: string, start: number): ListChange {
  const first = [...chapters].sort((a, b) => a.start - b.start)[0];
  if (first?.id === id && chapters.length > 1 && start > first.start) return { ok: false, message: "The take's first chapter always starts at the beginning of the take. Add a chapter where the next topic starts instead." };
  return checkTakeList(chapters.map((c) => (c.id === id ? { ...c, start: round3(Math.max(0, start)) } : c)));
}
export function removeFromList(chapters: ReadonlyArray<TakeChapter>, id: string): ListChange {
  return checkTakeList(chapters.filter((c) => c.id !== id));
}

const pad = (n: number) => String(n).padStart(2, '0');
/** 0:00, 12:05, 1:02:03; with `hours`, every stamp shows hours so the list lines up. */
export function stamp(sec: number, hours = false): string {
  const s = Math.max(0, Math.floor(sec + 0.0005));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h || hours ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

export interface Problem { level: 'block' | 'note'; text: string }

/**
 * Why YouTube would not show these chapters (block), or what is changed when copying (note). YouTube's
 * rules (support.google.com/youtube/answer/9884579): the first at 0:00, at least three in ascending
 * order, each at least 10 seconds long.
 */
export function youtubeProblems(list: ReadonlyArray<{ edited: number; title: string }>, total: number): Problem[] {
  const out: Problem[] = [];
  const sorted = [...list].sort((a, b) => a.edited - b.edited);
  if (sorted.length < YT_MIN_CHAPTERS) {
    const more = YT_MIN_CHAPTERS - sorted.length;
    out.push({ level: 'block', text: `YouTube shows chapters only when there are ${YT_MIN_CHAPTERS} or more. Add ${more} more.` });
  }
  if (sorted.length && Math.floor(sorted[0].edited) > 0) out.push({ level: 'note', text: `The first chapter starts at ${stamp(sorted[0].edited)}. YouTube needs one at 0:00, so it is copied as 0:00.` });
  sorted.forEach((c, i) => {
    const begin = i === 0 ? 0 : c.edited;
    const end = i + 1 < sorted.length ? sorted[i + 1].edited : total;
    const length = Math.floor(end) - Math.floor(begin);
    if (length < YT_MIN_LENGTH_SEC) out.push({ level: 'block', text: `"${c.title}" is ${Math.max(0, length)} s long in this edit. YouTube needs every chapter to be ${YT_MIN_LENGTH_SEC} seconds or longer.` });
  });
  return out;
}

/** The chapters as a YouTube description wants them: one line each, the first at 0:00. */
export function youtubeText(list: ReadonlyArray<{ edited: number; title: string }>): string {
  const sorted = [...list].sort((a, b) => a.edited - b.edited);
  const hours = sorted.some((c) => c.edited >= 3600);
  return sorted.map((c, i) => `${stamp(i === 0 ? 0 : c.edited, hours)} ${c.title.replace(/\s+/g, ' ').trim()}`).join('\n');
}

/** "1:05", "01:02:03", "75" or "75.5" as seconds; null when it is not a time. */
export function parseStamp(text: string): number | null {
  const t = text.trim();
  if (!/^\d+(?:\.\d+)?$|^\d{1,3}(?::\d{1,2}){1,2}(?:\.\d+)?$/.test(t)) return null;
  const parts = t.split(':').map(Number);
  if (parts.slice(1).some((p) => p >= 60)) return null;
  return round3(parts.reduce((sum, p) => sum * 60 + p, 0));
}

/**
 * A take's list with chapters added at `points` (seconds of that take, e.g. the moments marked with K
 * while recording), each kept only when it is 10 s or more from every chapter already there or added
 * before it, so the list stays one YouTube and podcast apps accept. A take with no chapters gets an
 * "Introduction" at 0:00 first, since a list starts at the beginning. `added` counts the points used.
 */
export function addPoints(chapters: ReadonlyArray<TakeChapter>, points: ReadonlyArray<{ start: number; title: string }>): ListChange & { added?: number } {
  const next: TakeChapter[] = [...chapters];
  let added = 0;
  for (const p of [...points].sort((a, b) => a.start - b.start)) {
    const start = round3(Math.max(0, p.start));
    const title = p.title.replace(/\s+/g, ' ').trim().slice(0, 100);
    if (!next.length && start >= CHAPTER_GAP_SEC) next.push({ id: NEW_CHAPTER_ID, start: 0, title: 'Introduction' });
    if (!title || next.some((c) => Math.abs(c.start - start) < CHAPTER_GAP_SEC)) continue;
    next.push({ id: NEW_CHAPTER_ID, start, title });
    added++;
  }
  if (!added) return { ok: false, message: 'Every marker is within 10 seconds of a chapter already, so none were added.' };
  const checked = checkTakeList(next);
  return checked.ok ? { ...checked, added } : checked;
}
