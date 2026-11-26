import { activeExtras, cardWindows, type ClipExtras, type HookWord } from './clipExtras';
import { clipZoomWords, zoomMoments, type ZoomMoment } from './clipZoom';
import type { Range, Word } from './adjust';

/**
 * What the clip review's preview draws for a clip's extras, from the same
 * rules the renderer uses (lib/clips/clipExtras.ts and clipZoom.ts are the
 * backend's own files): when the hook and end card show, where the zoom
 * punches land, and when the music ducks. The made file is the authority;
 * this is how close a browser gets with CSS and Web Audio.
 */

/** What the review sends for the extras panel (backend services/clipExtrasReview.ts). */
export interface ExtrasInfo {
  ai: { available: boolean };
  brand: { accent: string; logo: string | null; handles: Array<{ platform: string; label: string; handle: string }> };
  sounds: Array<{ file: string; name: string; duration: number }>;
  levels: number[] | null;
  levelsFrom: number;
  levelsPerSec: number;
  marks: number[];
}

export interface ClipExtrasView {
  extras: ClipExtras;
  hook: [number, number] | null;
  cta: [number, number] | null;
  moments: ZoomMoment[];
  /** The clip's words in clip seconds (for the music's ducking). */
  words: HookWord[];
  accent: string;
  /** The brand logo's address, when the end card shows it. */
  logo: string | null;
}

/** The loudness of the clip from its start, cut out of the review's wider window. */
export function clipLevels(info: Pick<ExtrasInfo, 'levels' | 'levelsFrom' | 'levelsPerSec'>, range: Range): number[] | null {
  if (!info.levels) return null;
  const from = Math.max(0, Math.round((range.startSec - info.levelsFrom) * info.levelsPerSec));
  const to = Math.round((range.endSec - info.levelsFrom) * info.levelsPerSec);
  return info.levels.slice(from, Math.max(from, to));
}

/** The preview of a clip's extras; null when none are on. */
export function extrasView(extras: ClipExtras, info: ExtrasInfo | null, words: ReadonlyArray<Word>, range: Range): ClipExtrasView | null {
  const active = activeExtras(extras);
  if (!Object.keys(active).length) return null;
  const lengthSec = range.endSec - range.startSec;
  const win = cardWindows(lengthSec, active);
  const clipWords = clipZoomWords(words, range.startSec, range.endSec);
  const moments = active.zoom ? zoomMoments({
    words: clipWords, lengthSec,
    levels: info ? clipLevels(info, range) : null, levelsPerSec: info?.levelsPerSec ?? 20,
    marks: (info?.marks ?? []).map((m) => m - range.startSec).filter((m) => m >= 0 && m <= lengthSec),
    avoid: [win.hook, win.cta].filter((w): w is [number, number] => Boolean(w)),
  }) : [];
  return {
    extras: active, hook: win.hook, cta: win.cta, moments, words: clipWords,
    accent: info?.brand.accent ?? '#C7F000',
    logo: active.cta?.logo && info?.brand.logo ? info.brand.logo : null,
  };
}
