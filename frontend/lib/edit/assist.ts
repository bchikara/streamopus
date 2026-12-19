/**
 * "Ask the editor" (backend services/editAssist): the proposals the server
 * sends and the pure rules that apply the chosen ones to the edit. Cuts go
 * through the same cutSource every transcript and clean-up cut uses, so the
 * applied edit removes exactly the proposed stretches, and all of them are
 * one undo step. Clips and chapters are not part of the edit's document
 * (clips are their own rows, chapters live on the take: lib/edit/chapters.ts),
 * so the panel applies those through their own REST calls.
 * Checked by lib/edit/__checks__/assist.check.mjs.
 */

import { round3, spans, totalLength, type EditDoc } from './doc';
import { cutSource } from './text';

export interface AssistRange { start: number; end: number }
interface Base { id: string; title: string; why: string; quote: string }
export type AssistProposal =
  | (Base & { kind: 'cut'; ranges: AssistRange[] })
  | (Base & { kind: 'clip'; start: number; end: number })
  | (Base & { kind: 'chapters'; chapters: Array<{ start: number; title: string }> });

export interface AssistAnswer {
  runId: string | null;
  source: 'rules' | 'ai' | 'none';
  command: string;
  proposals: AssistProposal[];
  dropped: number;
  note?: string;
}

export const EXAMPLES = ['Tighten this', 'Remove the filler words', 'Cut the first 2 minutes', 'Make a 30 s clip about pricing', 'Add chapters', 'Remove the tangents'];

/** Every proposal the server sends must be one of the three kinds with numbers that make sense; anything else is left out. */
export function readAnswer(raw: unknown): AssistAnswer | null {
  const r = raw as Partial<AssistAnswer> | null;
  if (!r || !Array.isArray(r.proposals)) return null;
  const num = (n: unknown) => typeof n === 'number' && Number.isFinite(n);
  const okRange = (x: AssistRange) => num(x.start) && num(x.end) && x.end > x.start;
  const proposals = r.proposals.filter((p): p is AssistProposal => {
    if (!p || typeof p.id !== 'string' || typeof p.title !== 'string') return false;
    if (p.kind === 'cut') return Array.isArray(p.ranges) && p.ranges.length > 0 && p.ranges.every(okRange);
    if (p.kind === 'clip') return okRange({ start: p.start, end: p.end });
    if (p.kind === 'chapters') return Array.isArray(p.chapters) && p.chapters.every((c) => num(c.start) && typeof c.title === 'string');
    return false;
  });
  return {
    runId: typeof r.runId === 'string' ? r.runId : null, source: r.source === 'ai' || r.source === 'rules' ? r.source : 'none',
    command: typeof r.command === 'string' ? r.command : 'other', proposals, dropped: typeof r.dropped === 'number' ? r.dropped : 0,
    ...(typeof r.note === 'string' ? { note: r.note } : {}),
  };
}

export const cutRanges = (chosen: ReadonlyArray<AssistProposal>): AssistRange[] => chosen.flatMap((p) => (p.kind === 'cut' ? p.ranges : []));

export interface AppliedCuts { doc: EditDoc; seconds: number; applied: string[] }

/**
 * The edit with every chosen cut removed (cuts of the take only; nothing else in
 * the document changes). `applied`: the cut proposals that changed something.
 * Null when none of them does (all already cut).
 */
export function applyCuts(doc: EditDoc, chosen: ReadonlyArray<AssistProposal>): AppliedCuts | null {
  let next = doc;
  const applied: string[] = [];
  for (const p of chosen) {
    if (p.kind !== 'cut') continue;
    let changed = false;
    for (const r of [...p.ranges].sort((a, b) => b.start - a.start)) {
      const made = cutSource(next, r.start, r.end);
      if (made) { next = made; changed = true; }
    }
    if (changed) applied.push(p.id);
  }
  if (!applied.length) return null;
  return { doc: next, seconds: round3(totalLength(doc) - totalLength(next)), applied };
}

/** Where proposed stretches of the take play in the edit now (EDITED seconds), for the timeline preview. */
export function editedSpans(doc: EditDoc, ranges: ReadonlyArray<AssistRange>): AssistRange[] {
  const out: AssistRange[] = [];
  for (const s of spans(doc)) {
    for (const r of ranges) {
      const a = Math.max(r.start, s.clip.start);
      const b = Math.min(r.end, s.clip.end);
      if (b - a < 0.0005 || s.clip.repeat || s.clip.hold) continue;
      const speed = s.clip.speed ?? 1;
      out.push({ start: round3(s.from + (a - s.clip.start) / speed), end: round3(s.from + (b - s.clip.start) / speed) });
    }
  }
  return out.sort((x, y) => x.start - y.start);
}

/** "Removes 1 min 12 s" and friends, for a cut proposal. */
export function lengthLabel(sec: number): string {
  if (sec < 60) return `${Math.max(0.1, Math.round(sec * 10) / 10)} s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec - m * 60);
  return s ? `${m} min ${s} s` : `${m} min`;
}

export const stamp = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

/** The undo step's name: "Assistant: 2 suggested cuts". */
export function stepLabel(cuts: number): string {
  return cuts === 1 ? 'Assistant: a suggested cut' : `Assistant: ${cuts} suggested cuts`;
}
