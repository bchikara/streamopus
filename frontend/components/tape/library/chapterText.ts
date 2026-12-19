/**
 * Chapters as the text people paste elsewhere. Two layouts cover the places
 * chapters go: "0:00 Title" (YouTube descriptions, Apple Podcasts episode
 * notes) and "(00:00) Title" (what Spotify's help page asks for).
 */

export interface Chapter { id: string; start: number; title: string; source: string; edited: boolean }

export type ChapterFormat = 'youtube' | 'spotify';

/** Both YouTube and Spotify ignore a list with fewer than three chapters. */
export const MIN_CHAPTERS_SHOWN = 3;
/** The closest two chapters may start (YouTube's rule, and the server's). */
export const MIN_GAP_SEC = 10;
/** Spotify wants more room between chapters. */
export const SPOTIFY_GAP_SEC = 30;

const pad = (n: number) => String(n).padStart(2, '0');

/** 0:00, 12:05, 1:02:03. With `hours`, every time shows hours, so the list lines up. */
export function stamp(sec: number, hours = false): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h || hours ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

function spotifyStamp(sec: number, hours: boolean): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return hours ? `(${pad(h)}:${pad(m)}:${pad(s % 60)})` : `(${pad(m)}:${pad(s % 60)})`;
}

/** One line per chapter, in time order, the first at 0:00. */
export function chaptersText(chapters: Chapter[], format: ChapterFormat): string {
  const sorted = [...chapters].sort((a, b) => a.start - b.start);
  const hours = sorted.some((c) => c.start >= 3600);
  return sorted
    .map((c, i) => {
      const at = i === 0 ? 0 : c.start;
      // A line break inside a title would split the chapter in two.
      const title = c.title.replace(/\s+/g, ' ').trim();
      return `${format === 'spotify' ? spotifyStamp(at, hours) : stamp(at, hours)} ${title}`;
    })
    .join('\n');
}

/** Why a player might not show this list, in one plain line; empty when it will. */
export function pasteWarning(chapters: Chapter[], format: ChapterFormat): string {
  if (chapters.length < MIN_CHAPTERS_SHOWN) return 'YouTube and Spotify only show chapters when there are 3 or more.';
  if (format !== 'spotify') return '';
  const sorted = [...chapters].sort((a, b) => a.start - b.start);
  const close = sorted.some((c, i) => i > 0 && Math.floor(c.start) - Math.floor(sorted[i - 1].start) < SPOTIFY_GAP_SEC);
  return close ? 'Spotify needs 30 seconds or more between chapters.' : '';
}

/** The chapter playing at `now`. */
export function currentChapter(chapters: Chapter[], now: number): string | null {
  let id: string | null = null;
  for (const c of chapters) if (c.start <= now + 0.05) id = c.id;
  return id;
}

/** Whether a new chapter can start at `sec`: not within 10 s of another one. */
export function canStartAt(chapters: Chapter[], sec: number, exceptId?: string): boolean {
  return chapters.every((c) => c.id === exceptId || Math.abs(c.start - sec) >= MIN_GAP_SEC);
}
