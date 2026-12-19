import { editedLength, pieceOf } from '../../utils/clipTime';
import { SOURCE_STRIDE, type EditDoc } from '../../utils/editSchema';

/**
 * The chapters in an export. Pure, no I/O (checked by __checks__/export-range.check.ts).
 *
 * Chapters are kept per recording (models/Chapter.ts) in its own seconds; the
 * export is given them on the edit's SOURCE axis (the take's as they are, an
 * added source's moved to its slot `at`), so chapters of added sources count
 * too. The rule is the editor's (frontend lib/edit/chapters.ts chaptersInEdit,
 * timeline branch): each starts where its stretch (to the next chapter of the
 * same source, or the source's end) first plays in the edit, through cuts and
 * reordering: its own start when that is kept, else the first kept moment of
 * its stretch. A chapter with nothing kept is left out. For the file only: one that
 * would start within MIN_GAP_SEC of the one before (the later title wins: the
 * earlier one has next to nothing left). The first chapter starts at 0, which
 * players and YouTube expect. Times are on the export's frame grid.
 *
 * The file carries them as MP4 chapters (QuickTime chapter track and Nero
 * `chpl`, which Apple apps, VLC and most players read) or ID3 CHAP frames in an
 * MP3 (what podcast apps read), written by ffmpeg from FFMETADATA.
 */

export interface TakeChapter { startSec: number; title: string }
/** A chapter in the exported file, EDITED seconds; `end` is where the next starts (the file's end for the last). */
export interface FileChapter { start: number; end: number; title: string }

export const MIN_GAP_SEC = 1;
const EPS = 0.0005;

/** Where each chapter's material first plays in the edit (EDITED seconds), or null when it was all cut. */
export function firstPlayed(clips: EditDoc['clips'], from: number, to: number): number | null {
  let edited = 0;
  let best: number | null = null;
  for (const c of clips) {
    // Where the stretch plays inside this clip, at its speed and direction (utils/clipTime.ts).
    const piece = pieceOf(c, from, to);
    if (piece) {
      const at = edited + piece.from;
      if (best === null || at < best) best = at;
    }
    edited += editedLength(c);
  }
  return best;
}

/**
 * The chapters of the exported file. `window` (EDITED seconds) for an export of part of the edit:
 * chapters are then counted from its start and those outside it left out. `fps` puts each start on a frame.
 */
export function fileChapters(doc: Pick<EditDoc, 'clips'>, chapters: TakeChapter[], durationSec: number, fps: number, window?: { from: number; to: number }): FileChapter[] {
  const sorted = [...chapters].filter((c) => c.title.trim()).sort((a, b) => a.startSec - b.startSec);
  const slot = (t: number) => Math.floor((t + EPS) / SOURCE_STRIDE);
  const starts: Array<{ start: number; title: string }> = [];
  sorted.forEach((c, i) => {
    // A chapter's stretch ends at the next chapter of its own source, or where that source's slot ends.
    const next = sorted[i + 1] && slot(sorted[i + 1].startSec) === slot(c.startSec) ? sorted[i + 1].startSec : (slot(c.startSec) + 1) * SOURCE_STRIDE;
    const at = firstPlayed(doc.clips, c.startSec, next);
    if (at !== null) starts.push({ start: at, title: c.title.trim() });
  });
  starts.sort((a, b) => a.start - b.start);
  const from = window?.from ?? 0;
  const to = window?.to ?? durationSec;
  // Only the last chapter starting at or before the window's start carries on into it.
  const before = starts.filter((s) => s.start <= from + EPS);
  const shown = [...(before.length ? [before[before.length - 1]] : []), ...starts.filter((s) => s.start > from + EPS && s.start < to - EPS)];
  const placed: Array<{ start: number; title: string }> = [];
  for (const s of shown) {
    const start = Math.max(0, Math.round((s.start - from) * fps) / fps);
    const last = placed[placed.length - 1];
    if (last && start - last.start < MIN_GAP_SEC) { placed[placed.length - 1] = { start: last.start, title: s.title }; continue; }
    placed.push({ start, title: s.title });
  }
  if (placed.length) placed[0].start = 0;
  const length = Math.max(0, to - from);
  return placed.map((p, i) => ({ start: p.start, end: placed[i + 1]?.start ?? length, title: p.title })).filter((c) => c.end > c.start);
}

/** A value on one FFMETADATA line: `= ; # \` escaped with a backslash (ffmpeg's rule); line breaks become a space. */
export const escapeMeta = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/[\\=;#]/g, (m) => `\\${m}`);

/** The FFMETADATA file that gives ffmpeg the chapters (milliseconds). */
export function ffmetadata(chapters: FileChapter[]): string {
  const ms = (s: number) => Math.round(s * 1000);
  return [';FFMETADATA1', ...chapters.flatMap((c) => ['[CHAPTER]', 'TIMEBASE=1/1000', `START=${ms(c.start)}`, `END=${ms(c.end)}`, `title=${escapeMeta(c.title)}`])].join('\n') + '\n';
}
