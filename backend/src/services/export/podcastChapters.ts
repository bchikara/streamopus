/**
 * The chapters of a finished export as a Podcasting 2.0 chapters file
 * (podcastindex.org namespace, `<podcast:chapters type="application/json+chapters">`,
 * format version 1.2.0: github.com/Podcastindex-org/podcast-namespace/blob/main/docs/examples/chapters/jsonChapters.md).
 * Pure, no I/O (checked by __checks__/podcast-chapters.check.ts).
 *
 * The times are the ones already written into the file (planChapters.ts:
 * mapped through the edit's cuts, the first at 0), so the JSON, the ID3 CHAP
 * frames in the MP3 and the "0:00 Title" list always agree. Apps that read
 * the JSON (Podcast Addict, Fountain, Podverse, Castamatic, Apple Podcasts
 * through the RSS tag) take `startTime` in seconds; `endTime` is optional
 * and given so a player need not guess the last chapter's end.
 */

export const PODCAST_CHAPTERS_TYPE = 'application/json+chapters';
export const PODCAST_CHAPTERS_VERSION = '1.2.0';

export interface PodcastChapter { startTime: number; endTime?: number; title: string }
export interface PodcastChapters { version: string; title?: string; fileName?: string; chapters: PodcastChapter[] }

const round3 = (n: number) => Math.round(n * 1000) / 1000;
// Control characters and line breaks never belong in a title a player shows on one line.
const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * The file's chapters (seconds of the file, `start` ascending as planChapters makes them) as the
 * JSON object. `durationSec` closes the last chapter; `fileName` is the audio file they belong to.
 */
export function podcastChapters(chapters: ReadonlyArray<{ start: number; title: string }>, opts: { durationSec?: number; title?: string; fileName?: string } = {}): PodcastChapters {
  const sorted = [...chapters].map((c) => ({ start: Math.max(0, c.start), title: clean(c.title) })).filter((c) => c.title).sort((a, b) => a.start - b.start);
  const end = typeof opts.durationSec === 'number' && opts.durationSec > 0 ? opts.durationSec : undefined;
  const list: PodcastChapter[] = sorted.map((c, i) => {
    const next = sorted[i + 1]?.start ?? end;
    return { startTime: round3(i === 0 ? 0 : c.start), ...(next !== undefined && next > c.start ? { endTime: round3(next) } : {}), title: c.title };
  });
  const title = opts.title ? clean(opts.title) : '';
  const fileName = opts.fileName ? clean(opts.fileName) : '';
  return { version: PODCAST_CHAPTERS_VERSION, ...(title ? { title } : {}), ...(fileName ? { fileName } : {}), chapters: list };
}

/** The download's name: the export's file name with its extension swapped for `.chapters.json`. */
export function chaptersFileName(fileName: string): string {
  const base = fileName.replace(/\.[a-z0-9]{1,5}$/i, '') || 'chapters';
  return `${base}.chapters.json`;
}

/** An attachment header that cannot be broken by the name: quotes and line breaks dropped, non-ASCII given as filename*. */
export function contentDisposition(name: string): string {
  const safe = name.replace(/["\\\u0000-\u001f\u007f]/g, '');
  const ascii = safe.replace(/[^\x20-\x7e]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}
