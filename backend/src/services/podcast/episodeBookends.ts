import path from 'path';
import { Export } from '../../models/Project';
import { forKind, readChoice, shiftChapters, withEnds, type ResolvedBookends } from '../../utils/bookendRules';
import { resolveBookends, showOfRecording } from '../bookends/showBookends';
import { bookendAudio, fetchBookends } from '../export/bookends';
import { addChapters } from '../export/renderExtras';

/**
 * A podcast episode's intro and outro (utils/bookendRules.ts). Chosen when the episode is made: the
 * show's (default), none, or other files; nothing is added when the export it is made from already
 * has them. Applied while its sound is stored (episodeMedia.ts), always at the podcast target of
 * -16 LUFS, so the finished episode is levelled as one programme.
 */

export const EPISODE_LOUDNESS = '-16' as const;

/** What the episode is made with, or the reason the choice cannot be used. */
export async function episodeBookends(raw: unknown, source: { kind: 'export' | 'take'; id: string }, userId: string): Promise<ResolvedBookends | null | string> {
  const choice = readChoice(raw);
  if (typeof choice === 'string') return choice;
  let projectId: string | null;
  if (source.kind === 'export') {
    const row = await Export.findById(source.id).select('projectId bookendAt').lean<{ projectId?: unknown; bookendAt?: number }>();
    // The export already starts with the intro: adding it again would play it twice.
    if (!row || typeof row.bookendAt === 'number') return null;
    projectId = row.projectId ? String(row.projectId) : null;
  } else projectId = await showOfRecording(source.id);
  if (!projectId) return null;
  return forKind(await resolveBookends(projectId, userId, choice), false);
}

/** SRT or VTT text with every time moved later by `by` seconds. */
export function shiftCaptionText(text: string | undefined, by: number): string | undefined {
  if (!text || by <= 0) return text;
  return text.replace(/(\d{2,}):(\d{2}):(\d{2})([,.])(\d{3})/g, (_m, h: string, mm: string, ss: string, sep: string, ms: string) => {
    const t = Math.round((Number(h) * 3600 + Number(mm) * 60 + Number(ss) + Number(ms) / 1000 + by) * 1000);
    const pad = (n: number, w = 2) => String(n).padStart(w, '0');
    return `${pad(Math.floor(t / 3600000))}:${pad(Math.floor(t / 60000) % 60)}:${pad(Math.floor(t / 1000) % 60)}${sep}${pad(t % 1000, 3)}`;
  });
}

export interface EpisodeSound { file: string; type: string; durationSec: number; chapters: Array<{ start: number; title: string }>; srt?: string; vtt?: string }

/** The episode's sound with its intro and outro, levelled to -16 LUFS; chapters and captions moved to match. */
export async function withEpisodeBookends<T extends EpisodeSound>(p: T, b: ResolvedBookends, dir: string, signal: AbortSignal): Promise<T> {
  const format = p.type === 'audio/mpeg' ? 'mp3' : 'm4a';
  const out = path.join(dir, `bookended.${format}`);
  const ctx = { signal, workDir: dir };
  const r = await bookendAudio({ mainPath: p.file, mainSec: p.durationSec, inputs: await fetchBookends(b, dir, signal), b, overlap: true, loudness: EPISODE_LOUDNESS, format, outPath: out }, ctx);
  const chapters = shiftChapters(p.chapters, r.plan);
  await addChapters(out, withEnds(chapters, r.plan.totalSec), format, ctx);
  return { ...p, file: out, durationSec: r.plan.totalSec, chapters, srt: shiftCaptionText(p.srt, r.plan.mainAt), vtt: shiftCaptionText(p.vtt, r.plan.mainAt) };
}
