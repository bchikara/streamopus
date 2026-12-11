/**
 * Segments of a take the browser could never upload (a refusal, a crash
 * journal that lost them). The client declares them with their place on the
 * take's timeline; the take is then assembled from the rest with the hole
 * filled (black and silence, services/takeStitchService.ts gapsBetween) and
 * the hole is recorded on the participant's take part, so a take with a gap is
 * never shown as whole. A segment that is missing but NOT declared lost still
 * blocks assembly (409): it may simply not have landed yet.
 * Pure: no database, so services/__checks__/take-gaps.check.ts runs it.
 */

export const TAKE_STREAMS = ['camera', 'screen', 'screen2', 'screen3', 'audio', 'wav', 'phone', 'music'] as const;
export type TakeStream = typeof TAKE_STREAMS[number];

export interface LostSegment { index: number; startMs: number; durationMs: number }
export type LostMap = Partial<Record<TakeStream, LostSegment[]>>;

/** A filled stretch, in seconds from the take's start. */
export interface TakeGap { stream: TakeStream; index: number; fromSec: number; toSec: number }

/** A take is at most a day long; anything past it is not a real timing. */
const MAX_MS = 24 * 60 * 60 * 1000;

const isMs = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_MS;

/**
 * The `lost` field of a take-complete body, checked against the declared
 * streams: only indexes inside a declared stream, each once, with sane
 * timings. Null when it is malformed (the request is refused, never guessed at).
 */
export function parseLost(raw: unknown, streams: Partial<Record<TakeStream, number>>): LostMap | null {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: LostMap = {};
  for (const [key, list] of Object.entries(raw as Record<string, unknown>)) {
    const declared = streams[key as TakeStream];
    if (!(TAKE_STREAMS as readonly string[]).includes(key) || !declared || !Array.isArray(list)) return null;
    const seen = new Set<number>();
    const items: LostSegment[] = [];
    for (const item of list) {
      const v = item as Record<string, unknown>;
      if (!v || typeof v !== 'object' || !Number.isInteger(v.index) || (v.index as number) < 0 || (v.index as number) >= declared) return null;
      if (!isMs(v.startMs) || !isMs(v.durationMs) || seen.has(v.index as number)) return null;
      seen.add(v.index as number);
      items.push({ index: v.index as number, startMs: Math.round(v.startMs), durationMs: Math.round(v.durationMs) });
    }
    // A stream whose every segment is lost has nothing to assemble; the client does not declare it.
    if (items.length >= declared) return null;
    if (items.length) out[key as TakeStream] = items.sort((a, b) => a.index - b.index);
  }
  return out;
}

/** Indexes in [0, declared) with no completed upload. Empty = safe to stitch. */
export function missingSegmentIndexes(present: Iterable<number>, declared: number): number[] {
  const have = new Set(present);
  const missing: number[] = [];
  for (let i = 0; i < declared; i++) if (!have.has(i)) missing.push(i);
  return missing;
}

/** Missing segments that were not declared lost: these may still be landing. */
export function stillExpected(missing: number[], lost: LostSegment[] | undefined): number[] {
  const gone = new Set((lost ?? []).map((l) => l.index));
  return missing.filter((i) => !gone.has(i));
}

/** The segment indexes to stitch, in order: every declared one except the lost. */
export function indexesToStitch(declared: number, lost: LostSegment[] | undefined): number[] {
  const gone = new Set((lost ?? []).map((l) => l.index));
  return Array.from({ length: declared }, (_, i) => i).filter((i) => !gone.has(i));
}

/** Where each lost segment sat on the take's timeline, in seconds. */
export function gapsOf(stream: TakeStream, lost: LostSegment[] | undefined): TakeGap[] {
  return (lost ?? []).map((l) => ({
    stream,
    index: l.index,
    fromSec: Math.round(l.startMs) / 1000,
    toSec: Math.round(l.startMs + l.durationMs) / 1000,
  }));
}
