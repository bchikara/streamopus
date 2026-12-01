/**
 * Each platform's limits checked live in the composer, from the rules the
 * server sends (GET /api/social/platforms `available[].rules`, built in
 * backend services/social/platformLimits.ts, which checks them again).
 * Errors stop Publish; notes are worth knowing. Pure, pinned by the check.
 */

export interface TextRule { key: string; label: string; max: number; maxHashtags?: number; required?: boolean }
export interface MediaRule {
  maxBytes: number; maxDurationSec: number; minDurationSec: number; aspects: string[]; bestAspect?: string;
  noteOverSec?: { sec: number; note: string };
}
export interface PlatformRules { text: TextRule[]; media: MediaRule }
export interface MediaFacts { sizeBytes: number; durationSec?: number; aspect: string }

const GB = 1024 ** 3;

export const hashtagCount = (text: string): number => (text.match(/(^|\s)#[\p{L}\p{N}_]+/gu) ?? []).length;

const size = (b: number): string => (b >= GB ? `${Math.round(b / GB)} GB` : `${Math.round(b / 1024 ** 2)} MB`);
const length = (s: number): string => (s >= 3600 ? `${s / 3600} hours` : s >= 60 ? `${Math.round(s / 60)} minutes` : `${s} seconds`);

export function mediaProblems(name: string, r: MediaRule, m: MediaFacts): { errors: string[]; notes: string[] } {
  const errors: string[] = [];
  const notes: string[] = [];
  const d = m.durationSec;
  if (m.sizeBytes > r.maxBytes) errors.push(`${name} takes files up to ${size(r.maxBytes)}; this one is ${size(m.sizeBytes)}.`);
  if (d !== undefined && d > r.maxDurationSec) errors.push(`${name} takes videos up to ${length(r.maxDurationSec)}; this one is ${length(Math.round(d))}.`);
  if (d !== undefined && d < r.minDurationSec) errors.push(`${name} needs a video of at least ${length(r.minDurationSec)}.`);
  if (r.aspects.length && !r.aspects.includes(m.aspect)) errors.push(`${name} takes ${r.aspects.join(' or ')} videos; this one is ${m.aspect}.`);
  else if (r.bestAspect && m.aspect !== r.bestAspect) notes.push(`${name} shows ${r.bestAspect} full screen; this ${m.aspect} video gets bars.`);
  if (r.noteOverSec && d !== undefined && d > r.noteOverSec.sec) notes.push(r.noteOverSec.note);
  return { errors, notes };
}

export function textProblems(rules: TextRule[], fields: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const r of rules) {
    const v = typeof fields[r.key] === 'string' ? (fields[r.key] as string) : '';
    if (r.required && !v.trim()) out.push(`Give it a ${r.label.toLowerCase()}.`);
    if (v.length > r.max) out.push(`Keep the ${r.label.toLowerCase()} to ${r.max.toLocaleString('en-US')} characters.`);
    if (r.maxHashtags && hashtagCount(v) > r.maxHashtags) out.push(`Use at most ${r.maxHashtags} hashtags in the ${r.label.toLowerCase()}; past that the platform ignores all of them.`);
  }
  return out;
}

/** Everything that stops one target, and its notes. */
export function targetProblems(name: string, rules: PlatformRules | undefined, media: MediaFacts, fields: Record<string, unknown>): { errors: string[]; notes: string[] } {
  if (!rules) return { errors: [], notes: [] };
  const m = mediaProblems(name, rules.media, media);
  return { errors: [...m.errors, ...textProblems(rules.text, fields)], notes: m.notes };
}
