/**
 * Where a clip is going and what shape each place takes: the one list of
 * platform targets (aspect, longest length, a recommended length, the parts
 * of a 9:16 picture the app's own buttons cover). Pure, no imports.
 *
 * Twin: frontend/lib/clips/platformFormats.ts is the same code below this
 * header (checked by utils/__checks__/platform-formats.check.ts). Change both.
 *
 * Reference: Opus Clip and CapCut export one clip per platform shape; Riverside
 * Magic Clips shows a safe-zone guide over the vertical preview. Limits from
 * each platform's creator help pages, November 2026. The editor's canvas
 * presets (youtube 16:9, vertical 9:16, square 1:1) use the same sizes.
 */

export type AspectId = '9:16' | '1:1' | '4:5' | '16:9';
export type PlatformId = 'youtube' | 'shorts' | 'tiktok' | 'reels' | 'instagram' | 'linkedin' | 'x';

export interface AspectSpec {
  readonly id: AspectId;
  readonly w: number;
  readonly h: number;
  /** Output size of the file, pixels. */
  readonly width: number;
  readonly height: number;
  readonly label: string;
}

/** Fractions of the picture the platform's own buttons and captions sit over. */
export interface SafeZone { readonly top: number; readonly bottom: number; readonly left: number; readonly right: number }

export interface PlatformSpec {
  readonly id: PlatformId;
  readonly label: string;
  /** The shapes it takes, the usual one first. */
  readonly aspects: readonly AspectId[];
  /** Longest video it takes, seconds; null when any clip length is fine. */
  readonly maxSec: number | null;
  /** The length that does best there, when the platform says so. */
  readonly recommend?: { readonly minSec: number; readonly maxSec: number };
  /** Only for 9:16. */
  readonly safeZone?: SafeZone;
}

export interface Target { platform: PlatformId; aspect: AspectId }
export interface FitRange { startSec: number; endSec: number }
export interface FitWord { start: number; end: number }

export const ASPECTS: Readonly<Record<AspectId, AspectSpec>> = {
  '9:16': { id: '9:16', w: 9, h: 16, width: 1080, height: 1920, label: 'Vertical 9:16' },
  '1:1': { id: '1:1', w: 1, h: 1, width: 1080, height: 1080, label: 'Square 1:1' },
  '4:5': { id: '4:5', w: 4, h: 5, width: 1080, height: 1350, label: 'Portrait 4:5' },
  '16:9': { id: '16:9', w: 16, h: 9, width: 1920, height: 1080, label: 'Wide 16:9' },
};
export const ASPECT_ORDER: readonly AspectId[] = ['9:16', '1:1', '4:5', '16:9'];

export const PLATFORMS: readonly PlatformSpec[] = [
  { id: 'tiktok', label: 'TikTok', aspects: ['9:16'], maxSec: 600, recommend: { minSec: 21, maxSec: 60 }, safeZone: { top: 0.08, bottom: 0.2, left: 0.06, right: 0.13 } },
  { id: 'shorts', label: 'YouTube Shorts', aspects: ['9:16'], maxSec: 180, safeZone: { top: 0.08, bottom: 0.2, left: 0.05, right: 0.12 } },
  { id: 'reels', label: 'Instagram Reels', aspects: ['9:16'], maxSec: 180, safeZone: { top: 0.11, bottom: 0.22, left: 0.06, right: 0.11 } },
  { id: 'instagram', label: 'Instagram feed', aspects: ['4:5', '1:1'], maxSec: 60 },
  { id: 'youtube', label: 'YouTube', aspects: ['16:9'], maxSec: null },
  { id: 'linkedin', label: 'LinkedIn', aspects: ['1:1', '16:9'], maxSec: 600 },
  { id: 'x', label: 'X', aspects: ['16:9', '1:1'], maxSec: 140 },
];

/** What a clip is made for before anyone chooses: the three vertical apps, one 9:16 file. */
export const DEFAULT_TARGETS: readonly Target[] = [
  { platform: 'tiktok', aspect: '9:16' },
  { platform: 'shorts', aspect: '9:16' },
  { platform: 'reels', aspect: '9:16' },
];

const EPS = 0.005;
/** Candidates must fill this share of the limit: a shorter late part would waste the room the platform gives. */
const MIN_FILL = 0.95;
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

export const isAspect = (v: unknown): v is AspectId => typeof v === 'string' && (ASPECT_ORDER as readonly string[]).includes(v);
export const platformOf = (id: string): PlatformSpec | undefined => PLATFORMS.find((p) => p.id === id);

/** 2 min 20 sec, 60 sec, 10 min. */
export function lengthWords(sec: number): string {
  const whole = Math.round(sec);
  if (whole <= 60) return `${whole} sec`;
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return s ? `${m} min ${s} sec` : `${m} min`;
}

/** The targets in a request body, or why they cannot be used. One shape per platform; order kept. */
export function cleanTargets(raw: unknown): Target[] | string {
  if (!Array.isArray(raw) || raw.length === 0) return 'Choose at least one place to post this clip.';
  const out: Target[] = [];
  for (const item of raw) {
    const t = item as { platform?: unknown; aspect?: unknown };
    const spec = typeof t.platform === 'string' ? platformOf(t.platform) : undefined;
    if (!spec) return 'That platform is not one Cue makes clips for.';
    const aspect = t.aspect === undefined ? spec.aspects[0] : t.aspect;
    if (!isAspect(aspect) || !spec.aspects.includes(aspect)) return `${spec.label} does not take ${String(aspect)} videos.`;
    if (!out.some((o) => o.platform === spec.id)) out.push({ platform: spec.id, aspect });
  }
  return out;
}

/** Every shape the targets need, each once, in a fixed order. */
export function aspectsOf(targets: readonly Target[]): AspectId[] {
  return ASPECT_ORDER.filter((a) => targets.some((t) => t.aspect === a));
}

/** The tightest length limit among the targets, and whose it is; null when none has one. */
export function lengthLimit(targets: readonly Target[]): { maxSec: number; platform: PlatformSpec } | null {
  let best: { maxSec: number; platform: PlatformSpec } | null = null;
  for (const t of targets) {
    const spec = platformOf(t.platform);
    if (spec?.maxSec != null && (!best || spec.maxSec < best.maxSec)) best = { maxSec: spec.maxSec, platform: spec };
  }
  return best;
}

/** One calm line when the clip is longer than a chosen platform takes; null when it fits. */
export function lengthWarning(lengthSec: number, targets: readonly Target[]): string | null {
  const limit = lengthLimit(targets);
  if (!limit || lengthSec <= limit.maxSec + EPS) return null;
  return `${limit.platform.label} takes up to ${lengthWords(limit.maxSec)}. This clip is ${lengthWords(lengthSec)}.`;
}

/** A gentle note when a platform says another length does better; null otherwise. */
export function lengthTip(lengthSec: number, targets: readonly Target[]): string | null {
  for (const t of targets) {
    const r = platformOf(t.platform)?.recommend;
    if (r && (lengthSec < r.minSec - EPS || lengthSec > r.maxSec + EPS)) {
      return `${platformOf(t.platform)?.label} clips tend to do best at ${r.minSec} to ${r.maxSec} sec.`;
    }
  }
  return null;
}

/** Longest clip for short-form places: Shorts and Reels take 3 min. */
export const CLIP_SHORT_MAX_SEC = 180;
/** Longest clip at all, when every chosen place takes 10 min or more (YouTube, TikTok, LinkedIn). */
export const CLIP_LONG_MAX_SEC = 600;
/** Shapes whose crop can follow the speaker: the narrow ones cut from a wide picture. */
export const FOLLOW_ASPECTS: readonly AspectId[] = ['9:16', '1:1', '4:5'];

/**
 * The longest a clip may be with these targets: 10 min when every one of them
 * takes that long (YouTube, TikTok, LinkedIn), else the short-form 3 min. A
 * platform under 3 min (Instagram feed, X) is a length warning with Trim to
 * fit, not a refusal, as before.
 */
export function clipMaxSec(targets: readonly Target[]): number {
  const long = targets.length > 0 && targets.every((t) => {
    const max = platformOf(t.platform)?.maxSec;
    return max === null || (max !== undefined && max >= CLIP_LONG_MAX_SEC);
  });
  return long ? CLIP_LONG_MAX_SEC : CLIP_SHORT_MAX_SEC;
}

/**
 * The part of a clip kept to fit `maxSec`. With a `score` it is the
 * highest-scoring part (ties go to the earliest); without one, the start.
 * Starts and ends land on word edges when there are words, so nothing is cut
 * mid-word. Returns the range unchanged when it already fits.
 */
export function trimToFit(
  range: FitRange, maxSec: number, words: readonly FitWord[], score?: (startSec: number, endSec: number) => number,
): FitRange & { kept: 'all' | 'start' | 'best' } {
  if (range.endSec - range.startSec <= maxSec + EPS) return { ...range, kept: 'all' };
  const inside = words.filter((w) => w.start >= range.startSec - EPS && w.end <= range.endSec + EPS);
  const endFor = (s: number): number => {
    const ends = inside.filter((w) => w.end > s + EPS && w.end <= s + maxSec + EPS).map((w) => w.end);
    return ends.length ? Math.max(...ends) : round3(s + maxSec);
  };
  const first = { startSec: range.startSec, endSec: endFor(range.startSec) };
  if (!score || inside.length === 0) return { ...first, kept: 'start' };
  let best = first;
  let bestScore = score(first.startSec, first.endSec);
  for (const w of inside) {
    if (w.start <= range.startSec + EPS) continue;
    const end = endFor(w.start);
    if (end - w.start < maxSec * MIN_FILL) break;
    const s = score(w.start, end);
    if (s > bestScore) { best = { startSec: w.start, endSec: end }; bestScore = s; }
  }
  return { ...best, kept: best === first ? 'start' : 'best' };
}

/**
 * Where the platforms' buttons sit over a picture of this shape: the widest
 * margin of each side among the chosen platforms that make it. For 9:16 with
 * none of them chosen, every vertical platform counts. Null when no platform
 * covers this shape.
 */
export function safeZoneFor(targets: readonly Target[], aspect: AspectId): SafeZone | null {
  const chosen = targets.filter((t) => t.aspect === aspect).map((t) => platformOf(t.platform)?.safeZone).filter((z): z is SafeZone => Boolean(z));
  const zones = chosen.length || aspect !== '9:16' ? chosen : PLATFORMS.map((p) => p.safeZone).filter((z): z is SafeZone => Boolean(z));
  if (!zones.length) return null;
  return {
    top: Math.max(...zones.map((z) => z.top)),
    bottom: Math.max(...zones.map((z) => z.bottom)),
    left: Math.max(...zones.map((z) => z.left)),
    right: Math.max(...zones.map((z) => z.right)),
  };
}
