/**
 * A show's intro and outro ("bookends"): saved once on the show, added to every export and podcast
 * episode unless one asks otherwise. Pure rules, no I/O (utils/__checks__/bookend-rules.check.ts).
 *
 * Research (2026-12-10): Riverside's brand kit and Descript's templates keep an intro and an outro per
 * show and put them on every export; Auphonic's intro/outro takes per-preset files, crossfades them into
 * the episode, ducks the music under the first words and levels the joined file as one programme, so the
 * episode keeps its loudness target. Cue does the same: placement here, the ffmpeg graph in
 * services/export/bookends.ts.
 *
 * Audio files (podcast MP3/M4A/WAV): the intro's last `crossfadeSec` plays under the start of the
 * episode, ducked while someone talks, and fades out; the outro starts `crossfadeSec` before the end,
 * fading in under the last words. Video files cannot overlap without moving the picture, so the picture
 * is joined end to end (a short dip through black) and the sound fades across each join instead.
 */

export const BOOKEND_KINDS = ['sound', 'video'] as const;
export type BookendKind = (typeof BOOKEND_KINDS)[number];

/** One saved intro or outro: an asset of the show owner's library, read once when it was chosen. */
export interface BookendFile { assetId: string; src: string; name: string; kind: BookendKind; durationSec: number }

/** What a show keeps. `duckDb`: how far the music goes down under speech (utils/mix.ts DUCK_DEPTHS). */
export interface ShowBookendSettings { intro?: BookendFile; outro?: BookendFile; crossfadeSec: number; duckDb: number }

/** An export's or episode's own choice: the show's (default), none, or other files from the library. */
export type BookendChoice = { mode: 'show' } | { mode: 'none' } | { mode: 'custom'; intro: string | null; outro: string | null };

/** What one export or episode is made with: copied at request time, so a later change to the show does not alter it. */
export interface ResolvedBookends { intro?: BookendFile; outro?: BookendFile; crossfadeSec: number; duckDb: number }

export const MAX_INTRO_SEC = 90;
export const MAX_OUTRO_SEC = 120;
export const MAX_BOOKEND_MB = 200;
export const CROSSFADE_MIN = 0;
export const CROSSFADE_MAX = 5;
export const DEFAULT_CROSSFADE = 2;
export const DEFAULT_DUCK_DB = 12;
export const DUCK_LIMITS = { min: 3, max: 24 } as const;
/** A video join dips through black for this long at each side. */
export const VIDEO_DIP_SEC = 0.5;
/** The preview plays this much of the episode after the intro and before the outro. */
export const PREVIEW_SPAN_SEC = 15;

export const DEFAULT_SETTINGS: ShowBookendSettings = { crossfadeSec: DEFAULT_CROSSFADE, duckDb: DEFAULT_DUCK_DB };

const OBJECT_ID = /^[a-f\d]{24}$/i;
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** The crossfade and ducking a request asks for, or the reason they cannot be used. */
export function readTiming(body: { crossfadeSec?: unknown; duckDb?: unknown }, current: ShowBookendSettings): { crossfadeSec: number; duckDb: number } | string {
  const x = body.crossfadeSec === undefined ? current.crossfadeSec : Number(body.crossfadeSec);
  if (!Number.isFinite(x) || x < CROSSFADE_MIN || x > CROSSFADE_MAX) return `The crossfade can be ${CROSSFADE_MIN} to ${CROSSFADE_MAX} seconds.`;
  const d = body.duckDb === undefined ? current.duckDb : Number(body.duckDb);
  if (!Number.isFinite(d) || d < DUCK_LIMITS.min || d > DUCK_LIMITS.max) return `The music can go down ${DUCK_LIMITS.min} to ${DUCK_LIMITS.max} dB under speech.`;
  return { crossfadeSec: round3(x), duckDb: Math.round(d) };
}

/** A slot in a request: absent = keep, null = clear, an asset id = use that asset. */
export function readSlot(v: unknown): 'keep' | null | string | false {
  if (v === undefined) return 'keep';
  if (v === null || v === '') return null;
  return typeof v === 'string' && OBJECT_ID.test(v) ? v : false;
}

/** An export's or episode's choice from its request body; absent = the show's. */
export function readChoice(v: unknown): BookendChoice | string {
  if (v === undefined || v === null || v === 'show') return { mode: 'show' };
  if (v === 'none') return { mode: 'none' };
  if (typeof v !== 'object' || Array.isArray(v)) return 'Choose the show\'s intro and outro, none, or other files.';
  const o = v as { mode?: unknown; intro?: unknown; outro?: unknown };
  if (o.mode === 'show' || o.mode === 'none') return { mode: o.mode };
  if (o.mode !== 'custom') return 'Choose the show\'s intro and outro, none, or other files.';
  const intro = readSlot(o.intro);
  const outro = readSlot(o.outro);
  if (intro === false || outro === false) return 'Pick the intro and outro from your library.';
  const pick = (s: 'keep' | null | string) => (s === 'keep' ? null : s);
  return { mode: 'custom', intro: pick(intro), outro: pick(outro) };
}

/** Why a file cannot be an intro or outro, or null when it can. */
export function fileProblem(which: 'intro' | 'outro', probe: { durationSec: number; audio: boolean; video: boolean }, sizeBytes: number): string | null {
  if (!probe.audio && !probe.video) return 'That file has no sound or picture.';
  if (!probe.audio) return 'An intro or outro needs sound. Pick a file with sound.';
  if (sizeBytes > MAX_BOOKEND_MB * 1024 * 1024) return `An intro or outro can be up to ${MAX_BOOKEND_MB} MB.`;
  const most = which === 'intro' ? MAX_INTRO_SEC : MAX_OUTRO_SEC;
  if (!(probe.durationSec > 0.5)) return 'That file is too short to use.';
  if (probe.durationSec > most) return `An ${which} can be up to ${most} seconds. Trim it, then pick it again.`;
  return null;
}

/** Bookends that apply to a file of this kind: video files take only video bookends (a sound has no picture to show). */
export function forKind(b: ResolvedBookends | null | undefined, picture: boolean): ResolvedBookends | null {
  if (!b) return null;
  const fits = (f?: BookendFile) => (f && (!picture || f.kind === 'video') ? f : undefined);
  const intro = fits(b.intro);
  const outro = fits(b.outro);
  return intro || outro ? { ...(intro ? { intro } : {}), ...(outro ? { outro } : {}), crossfadeSec: b.crossfadeSec, duckDb: b.duckDb } : null;
}

/** Plain words for bookends that a video export leaves out because they are sound only. */
export function soundOnlyNote(b: ResolvedBookends | null | undefined): string | null {
  if (!b) return null;
  const left = [b.intro?.kind === 'sound' ? 'intro' : '', b.outro?.kind === 'sound' ? 'outro' : ''].filter(Boolean);
  return left.length ? `The show's ${left.join(' and ')} ${left.length > 1 ? 'are' : 'is'} sound only, so ${left.length > 1 ? 'they were' : 'it was'} added to audio exports and episodes, not to this video.` : null;
}

export interface BookendPlan {
  /** Where each part starts in the finished file, seconds. */
  mainAt: number; outroAt: number | null;
  /** Seconds the parts overlap at each join (0 for video). */
  introOverlap: number; outroOverlap: number;
  /** Fades: the intro's sound fades out over its last `introFade`, the outro's in over its first `outroFade`. */
  introFade: number; outroFade: number;
  totalSec: number;
}

/**
 * Where the intro, the episode and the outro sit. `overlap` (audio files): the joins overlap by the
 * crossfade, never more than half the intro or outro or a quarter of the episode. Without it (video)
 * they sit end to end and the crossfade is spent as fades inside the intro and outro.
 */
export function planBookends(introSec: number, mainSec: number, outroSec: number, crossfadeSec: number, overlap: boolean): BookendPlan {
  const x = clamp(crossfadeSec, 0, CROSSFADE_MAX);
  const inX = introSec > 0 ? Math.min(x, introSec / 2, mainSec / 4) : 0;
  const outX = outroSec > 0 ? Math.min(x, outroSec / 2, mainSec / 4) : 0;
  const introOverlap = overlap ? inX : 0;
  const outroOverlap = overlap ? outX : 0;
  const mainAt = introSec > 0 ? introSec - introOverlap : 0;
  const outroAt = outroSec > 0 ? mainAt + mainSec - outroOverlap : null;
  const totalSec = outroAt !== null ? outroAt + outroSec : mainAt + mainSec;
  return { mainAt: round3(mainAt), outroAt: outroAt === null ? null : round3(outroAt), introOverlap: round3(introOverlap), outroOverlap: round3(outroOverlap), introFade: round3(inX), outroFade: round3(outX), totalSec: round3(totalSec) };
}

/** Chapters (seconds of the episode) moved to where the episode sits; an intro gets a chapter of its own when there are chapters. */
export function shiftChapters<T extends { start: number; title: string; end?: number }>(chapters: T[], plan: BookendPlan): T[] {
  if (!chapters.length || plan.mainAt <= 0) return chapters;
  const by = plan.mainAt;
  const moved = chapters.map((c) => ({ ...c, start: round3(c.start + by), ...(typeof c.end === 'number' ? { end: round3(c.end + by) } : {}) }));
  const intro = { ...chapters[0], start: 0, title: 'Intro', ...(typeof chapters[0].end === 'number' ? { end: moved[0].start } : {}) };
  return [intro, ...moved];
}

/** Chapters with an end each (the next one's start, the last one the file's end), as a file's chapter list needs. */
export const withEnds = (chapters: Array<{ start: number; title: string }>, totalSec: number): Array<{ start: number; end: number; title: string }> =>
  chapters.map((c, i) => ({ start: c.start, title: c.title, end: i + 1 < chapters.length ? chapters[i + 1].start : totalSec }));

/** Caption cues moved by the same amount. */
export const shiftCues = <T extends { start: number; end: number }>(cues: T[], by: number): T[] => (by > 0 ? cues.map((c) => ({ ...c, start: round3(c.start + by), end: round3(c.end + by) })) : cues);
