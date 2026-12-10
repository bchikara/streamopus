/**
 * The proposal contract of "Ask the editor": the only edits the assistant can
 * ever suggest, all built from operations the editor already has. Every
 * proposal is in SOURCE seconds of the edit's own take; nothing here touches
 * the edit itself (the editor applies what the person approves, one undo step).
 *   cut       remove these stretches of the take (a transcript cut, filler or silence removal)
 *   clip      make a clip of this stretch (POST /api/clips/selection)
 *   chapters  replace the take's chapter list with this one
 * `validateProposals` is the gate every proposal passes, rules or AI alike:
 * numbers must be finite and inside the take, cuts never split a word, a cut
 * that overlaps another badly is dropped, chapters keep YouTube's 10 s gap,
 * and every text is plain and short. Pure: the checks pin it.
 */

export interface Range { start: number; end: number }
export interface ChapterPoint { start: number; title: string }

interface Base { id: string; title: string; why: string }
export type Proposal =
  | (Base & { kind: 'cut'; ranges: Range[] })
  | (Base & { kind: 'clip'; start: number; end: number })
  | (Base & { kind: 'chapters'; chapters: ChapterPoint[] });
export type ProposalKind = Proposal['kind'];
/** A proposal before validation: shape unknown, ids assigned by the server. */
export type RawProposal = Proposal extends infer P ? (P extends Proposal ? Omit<P, 'id'> : never) : never;

export interface TimedWord { start: number; end: number; text: string }
export interface ValidateContext { duration: number; words: ReadonlyArray<TimedWord> }
export interface Validated { kept: Proposal[]; dropped: number }

export const LIMITS = {
  proposals: 30, rangesPerCut: 600, minCutSec: 0.05, clipMinSec: 3, clipMaxSec: 600,
  chapters: 50, chapterGapSec: 10, titleChars: 80, whyChars: 240, keepAtLeastSec: 1,
  /** Two cuts may share this much (rounding at a shared edge); more and the later one is dropped. */
  overlapSec: 0.25,
} as const;

const EPS = 0.0005;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** Plain, short text: no tags, no control characters, one line. */
export function plainText(raw: unknown, max: number): string {
  if (typeof raw !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  const t = raw.replace(/[\u0000-\u001f\u007f<>]+/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** Index of the word that holds `t` strictly inside it, or -1 (binary search; words ascend). */
function wordAround(words: ReadonlyArray<TimedWord>, t: number): number {
  let lo = 0;
  let hi = words.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const w = words[mid];
    if (t <= w.start + EPS) hi = mid - 1;
    else if (t >= w.end - EPS) lo = mid + 1;
    else return mid;
  }
  return -1;
}

/** A range moved out to whole words (a cut never splits one), or null when it is not inside the take. */
export function snapRange(r: unknown, ctx: ValidateContext): Range | null {
  const x = r as Partial<Range> | null;
  if (!x || !finite(x.start) || !finite(x.end)) return null;
  if (x.start < -EPS || x.end > ctx.duration + EPS || x.end - x.start < LIMITS.minCutSec) return null;
  const a = wordAround(ctx.words, x.start);
  const b = wordAround(ctx.words, x.end);
  const start = r3(Math.max(0, a >= 0 ? ctx.words[a].start : x.start));
  const end = r3(Math.min(ctx.duration, b >= 0 ? ctx.words[b].end : x.end));
  return end - start >= LIMITS.minCutSec ? { start, end } : null;
}

/** Sorted, touching ranges joined. */
export function mergeRanges(list: ReadonlyArray<Range>): Range[] {
  const out: Range[] = [];
  for (const r of [...list].sort((p, q) => p.start - q.start)) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end + EPS) last.end = Math.max(last.end, r.end);
    else out.push({ ...r });
  }
  return out;
}

const overlapOf = (a: Range, b: Range) => Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
export const secondsOf = (ranges: ReadonlyArray<Range>) => r3(ranges.reduce((s, r) => s + (r.end - r.start), 0));

/** A cut's ranges checked against the cuts already kept; null when it must be dropped. */
function checkCut(raw: unknown, ctx: ValidateContext, taken: Range[]): Range[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > LIMITS.rangesPerCut) return null;
  const snapped = raw.map((r) => snapRange(r, ctx));
  if (snapped.some((r) => r === null)) return null;
  const ranges = mergeRanges(snapped as Range[]);
  for (const r of ranges) {
    for (const t of taken) if (overlapOf(r, t) > LIMITS.overlapSec) return null;
  }
  const trimmed = ranges.map((r) => {
    let { start, end } = r;
    for (const t of taken) {
      if (t.start <= start + EPS && t.end > start) start = t.end;
      if (t.end >= end - EPS && t.start < end) end = t.start;
    }
    return { start: r3(start), end: r3(end) };
  }).filter((r) => r.end - r.start >= LIMITS.minCutSec);
  if (!trimmed.length) return null;
  const left = ctx.duration - secondsOf(mergeRanges([...taken, ...trimmed]));
  return left >= LIMITS.keepAtLeastSec ? trimmed : null;
}

function checkClip(p: { start?: unknown; end?: unknown }, ctx: ValidateContext): Range | null {
  if (!finite(p.start) || !finite(p.end)) return null;
  const r = snapRange({ start: p.start, end: p.end }, ctx);
  if (!r) return null;
  const len = r.end - r.start;
  return len >= LIMITS.clipMinSec && len <= LIMITS.clipMaxSec ? r : null;
}

function checkChapters(raw: unknown, ctx: ValidateContext): ChapterPoint[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > LIMITS.chapters) return null;
  const points = raw.map((c) => c as Partial<ChapterPoint>);
  if (points.some((c) => !finite(c.start) || c.start < -EPS || c.start >= ctx.duration)) return null;
  const out: ChapterPoint[] = [];
  for (const c of [...points].sort((a, b) => Number(a.start) - Number(b.start))) {
    const title = plainText(c.title, LIMITS.titleChars);
    const start = r3(Math.max(0, Number(c.start)));
    if (!title) return null;
    const last = out[out.length - 1];
    if (last && start - last.start < LIMITS.chapterGapSec) continue;
    out.push({ start, title });
  }
  return out;
}

/** One proposal checked; null when it must be dropped. */
function checkOne(p: RawProposal, ctx: ValidateContext, taken: Range[], id: string): Proposal | null {
  const title = plainText(p.title, LIMITS.titleChars);
  const why = plainText(p.why, LIMITS.whyChars);
  if (!title) return null;
  if (p.kind === 'cut') {
    const ranges = checkCut((p as { ranges?: unknown }).ranges, ctx, taken);
    if (!ranges) return null;
    taken.push(...ranges);
    return { id, kind: 'cut', title, why, ranges };
  }
  if (p.kind === 'clip') {
    const r = checkClip(p as { start?: unknown; end?: unknown }, ctx);
    return r ? { id, kind: 'clip', title, why, start: r.start, end: r.end } : null;
  }
  if (p.kind === 'chapters') {
    const chapters = checkChapters((p as { chapters?: unknown }).chapters, ctx);
    return chapters ? { id, kind: 'chapters', title, why, chapters } : null;
  }
  return null;
}

/**
 * Every proposal that passes, in order, with server ids `p1`, `p2`...; the
 * count of those dropped (out of the take, overlapping, wrong shape, or past
 * the limit). Cuts are checked against the cuts kept before them.
 */
export function validateProposals(raw: ReadonlyArray<unknown>, ctx: ValidateContext): Validated {
  const kept: Proposal[] = [];
  const taken: Range[] = [];
  let dropped = 0;
  for (const item of raw) {
    const p = item as RawProposal | null;
    const ok = p && typeof p === 'object' && kept.length < LIMITS.proposals ? checkOne(p, ctx, taken, `p${kept.length + 1}`) : null;
    if (ok) kept.push(ok); else dropped++;
  }
  return { kept, dropped };
}

/** The words a proposal's stretches hold, for the before/after shown with it. */
export function quoteOf(ranges: ReadonlyArray<Range>, words: ReadonlyArray<TimedWord>, max = 220): string {
  const parts: string[] = [];
  for (const r of ranges) {
    const inside = words.filter((w) => w.start >= r.start - EPS && w.end <= r.end + EPS).map((w) => w.text.trim()).join(' ');
    if (inside) parts.push(inside);
    if (parts.join(' … ').length > max) break;
  }
  return plainText(parts.join(' … '), max);
}

/** The ids asked for, when every one is a proposal of the run; else null. */
export function pickIds(raw: unknown, proposals: ReadonlyArray<{ id?: unknown }>): string[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > LIMITS.proposals) return null;
  const known = new Set(proposals.map((p) => String(p.id)));
  const ids = [...new Set(raw)];
  return ids.every((id): id is string => typeof id === 'string' && known.has(id)) ? ids : null;
}
