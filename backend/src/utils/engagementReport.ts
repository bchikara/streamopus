import { ENGAGEMENT_DROP_MIN, ENGAGEMENT_DROP_OFFS, ENGAGEMENT_DROP_SHARE } from '../config/liveInsightLimits';
import type { Reading } from './viewerStats';

/**
 * The per-session engagement report, the pure parts (tracker
 * ana-session-engagement; services/engagement/report.ts reads the rows).
 * YouTube Studio's live analytics and Twitch's stream summary lead with
 * concurrent viewers over time, peak and average, then chat; Twitch marks
 * where viewers left. Only real readings go in: a destination that could
 * not count viewers adds nothing (never a zero), and every section can be
 * empty, saying so.
 */

export interface DestIn { status: string; points: ReadonlyArray<Reading> }
export interface StreamIn { startedAt: number; endedAt: number | null; dests: ReadonlyArray<DestIn> }
export interface ViewerPoint { at: number; n: number }
export interface DropOff { atSec: number; from: number; to: number; lost: number }
export interface StreamViewers { startedAt: number; endedAt: number | null; points: ViewerPoint[]; peak: number; peakAtSec: number; avg: number; dropOffs: DropOff[] }

const STEP_MS = 30_000;

/** The value a destination held at `at`: its last reading at or before then (none before its first). */
function heldAt(points: ReadonlyArray<Reading>, at: number): number | null {
  let v: number | null = null;
  for (const p of points) { if (p.at <= at) v = p.n; else break; }
  return v;
}

/**
 * One stream's concurrent viewers across its destinations that really
 * counted: summed on a 30 s grid, each destination holding its last reading.
 * Null when no destination counted anyone (nothing to show, not zero).
 */
export function streamViewers(s: StreamIn): StreamViewers | null {
  const counted = s.dests
    .filter((d) => d.status === 'counting' || d.points.length > 0)
    .map((d) => d.points.filter((p) => Number.isFinite(p.at) && Number.isFinite(p.n) && p.n >= 0).slice().sort((a, b) => a.at - b.at))
    .filter((pts) => pts.length > 0);
  if (!counted.length) return null;
  const last = Math.max(...counted.map((pts) => pts[pts.length - 1].at));
  const points: ViewerPoint[] = [];
  for (let at = 0; at <= last; at += STEP_MS) {
    let n = 0;
    let any = false;
    for (const pts of counted) { const v = heldAt(pts, at); if (v !== null) { n += v; any = true; } }
    if (any) points.push({ at, n });
  }
  if (!points.length) return null;
  const peakPoint = points.reduce((best, p) => (p.n > best.n ? p : best), points[0]);
  const avg = points.reduce((sum, p) => sum + p.n, 0) / points.length;
  return { startedAt: s.startedAt, endedAt: s.endedAt, points, peak: peakPoint.n, peakAtSec: Math.round(peakPoint.at / 1000), avg: Number(avg.toFixed(1)), dropOffs: dropOffs(points) };
}

/**
 * Where viewers left: each fall from a high point to the low point after it
 * that lost at least ENGAGEMENT_DROP_SHARE of the viewers and
 * ENGAGEMENT_DROP_MIN people, largest first. The end of the stream (the last
 * reading) is not a drop-off: everyone leaves then.
 */
export function dropOffs(points: ReadonlyArray<ViewerPoint>): DropOff[] {
  const out: DropOff[] = [];
  let i = 0;
  while (i < points.length - 1) {
    if (points[i + 1].n >= points[i].n) { i++; continue; }
    const top = points[i];
    let j = i + 1;
    while (j + 1 < points.length && points[j + 1].n <= points[j].n) j++;
    const bottom = points[j];
    const lost = top.n - bottom.n;
    const atEnd = j === points.length - 1 && bottom.n === 0;
    if (!atEnd && lost >= ENGAGEMENT_DROP_MIN && lost >= ENGAGEMENT_DROP_SHARE * top.n) out.push({ atSec: Math.round(top.at / 1000), from: top.n, to: bottom.n, lost });
    i = j;
  }
  return out.sort((a, b) => b.lost - a.lost || a.atSec - b.atSec).slice(0, ENGAGEMENT_DROP_OFFS);
}

/** Peak and time-weighted average across every stream of the session (null with no counts at all). */
export function overallViewers(streams: ReadonlyArray<StreamViewers>): { peak: number; avg: number } | null {
  const pts = streams.flatMap((s) => s.points);
  if (!pts.length) return null;
  return { peak: Math.max(...streams.map((s) => s.peak)), avg: Number((pts.reduce((a, p) => a + p.n, 0) / pts.length).toFixed(1)) };
}

/** Chat messages per minute from a stream's start, for the line beside the viewers. */
export function chatPerMinute(at: ReadonlyArray<number>, startedAt: number, endedAt: number): number[] {
  const minutes = Math.max(1, Math.ceil((endedAt - startedAt) / 60_000));
  const out = new Array<number>(Math.min(minutes, 24 * 60)).fill(0);
  for (const t of at) {
    const m = Math.floor((t - startedAt) / 60_000);
    if (m >= 0 && m < out.length) out[m]++;
  }
  return out;
}

export interface PollIn { question: string; status: string; voters: number }
export interface QuestionIn { answered: boolean; upvotes: number; status: string }

/** Polls and Q&A as used: polls with their voters, questions asked, answered and upvoted. */
export function interactSummary(polls: ReadonlyArray<PollIn>, questions: ReadonlyArray<QuestionIn>) {
  const asked = questions.filter((q) => q.status !== 'hidden');
  return {
    polls: polls.map((p) => ({ question: p.question, voters: p.voters, closed: p.status === 'closed' })),
    votes: polls.reduce((n, p) => n + p.voters, 0),
    questions: asked.length,
    answered: asked.filter((q) => q.answered).length,
    upvotes: asked.reduce((n, q) => n + q.upvotes, 0),
  };
}

export interface MoneyIn { kind: string; amount?: number | null; currency?: string | null }

/** Alerts by kind and tips summed per currency (never across currencies; Bits stay Bits). */
export function alertsSummary(alerts: ReadonlyArray<MoneyIn>, paidChat: ReadonlyArray<MoneyIn>) {
  const byKind: Record<string, number> = {};
  for (const a of alerts) byKind[a.kind] = (byKind[a.kind] ?? 0) + 1;
  const tips = new Map<string, { total: number; count: number }>();
  const add = (m: MoneyIn) => {
    if (typeof m.amount !== 'number' || !Number.isFinite(m.amount) || m.amount <= 0 || !m.currency) return;
    const cur = tips.get(m.currency) ?? { total: 0, count: 0 };
    tips.set(m.currency, { total: Number((cur.total + m.amount).toFixed(2)), count: cur.count + 1 });
  };
  alerts.filter((a) => a.kind === 'tip').forEach(add);
  paidChat.forEach(add);
  return {
    total: alerts.length,
    byKind,
    paidChat: paidChat.length,
    tips: [...tips].map(([currency, v]) => ({ currency, total: v.total, count: v.count })).sort((a, b) => b.count - a.count),
  };
}
