/**
 * The per-session engagement report as the page reads it (backend
 * services/engagement/report.ts, GET /api/engagement/sessions/:id). Pure:
 * parsing that drops anything malformed, and the plain words each section
 * shows, including what it says when there is nothing. Checked by
 * lib/engagement/__checks__/engagement-view.check.mjs.
 */

export interface ViewerPoint { at: number; n: number }
export interface DropOff { atSec: number; from: number; to: number; lost: number }
export interface StreamViewers { startedAt: number; endedAt: number | null; points: ViewerPoint[]; peak: number; peakAtSec: number; avg: number; dropOffs: DropOff[] }
export interface Chatter { name: string; platform: string; messages: number }
export interface PollRow { question: string; voters: number; closed: boolean }
export interface Tip { currency: string; total: number; count: number }

export interface EngagementReport {
  session: { id: string; name: string; live: boolean };
  aired: Array<{ startedAt: number; endedAt: number }>;
  viewers: { overall: { peak: number; avg: number } | null; streams: StreamViewers[] };
  chat: { total: number; platforms: Record<string, number>; topChatters: Chatter[]; perMinute: number[][] };
  interact: { polls: PollRow[]; votes: number; questions: number; answered: number; upvotes: number };
  alerts: { total: number; byKind: Record<string, number>; paidChat: number; tips: Tip[] };
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const nonNeg = (v: unknown): number => Math.max(0, num(v) ?? 0);
const str = (v: unknown, max = 120): string => (typeof v === 'string' ? v.slice(0, max) : '');
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const counts = (v: unknown): Record<string, number> => (isObj(v) ? Object.fromEntries(Object.entries(v).filter(([, n]) => num(n) !== null && (n as number) >= 0).map(([k, n]) => [k.slice(0, 24), n as number])) : {});

function readStream(v: unknown): StreamViewers | null {
  if (!isObj(v) || num(v.startedAt) === null) return null;
  const points = arr(v.points).flatMap((p) => (isObj(p) && num(p.at) !== null && num(p.n) !== null ? [{ at: p.at as number, n: Math.max(0, p.n as number) }] : []));
  if (!points.length) return null;
  const dropOffs = arr(v.dropOffs).flatMap((d) => (isObj(d) && num(d.atSec) !== null ? [{ atSec: nonNeg(d.atSec), from: nonNeg(d.from), to: nonNeg(d.to), lost: nonNeg(d.lost) }] : []));
  return { startedAt: v.startedAt as number, endedAt: num(v.endedAt), points, peak: nonNeg(v.peak), peakAtSec: nonNeg(v.peakAtSec), avg: nonNeg(v.avg), dropOffs };
}

export function parseReport(raw: unknown): EngagementReport | null {
  if (!isObj(raw) || !isObj(raw.session) || !isObj(raw.viewers) || !isObj(raw.chat) || !isObj(raw.interact) || !isObj(raw.alerts)) return null;
  const s = raw.session; const v = raw.viewers; const c = raw.chat; const i = raw.interact; const a = raw.alerts;
  const overall = isObj(v.overall) && num(v.overall.peak) !== null ? { peak: nonNeg(v.overall.peak), avg: nonNeg(v.overall.avg) } : null;
  return {
    session: { id: str(s.id, 40), name: str(s.name, 200) || 'Session', live: s.live === true },
    aired: arr(raw.aired).flatMap((w) => (isObj(w) && num(w.startedAt) !== null && num(w.endedAt) !== null ? [{ startedAt: w.startedAt as number, endedAt: w.endedAt as number }] : [])),
    viewers: { overall, streams: arr(v.streams).flatMap((x) => { const r = readStream(x); return r ? [r] : []; }) },
    chat: {
      total: nonNeg(c.total), platforms: counts(c.platforms),
      topChatters: arr(c.topChatters).flatMap((x) => (isObj(x) && str(x.name) ? [{ name: str(x.name, 60), platform: str(x.platform, 16), messages: nonNeg(x.messages) }] : [])),
      perMinute: arr(c.perMinute).map((m) => arr(m).map(nonNeg)),
    },
    interact: {
      polls: arr(i.polls).flatMap((p) => (isObj(p) && str(p.question) ? [{ question: str(p.question, 200), voters: nonNeg(p.voters), closed: p.closed === true }] : [])),
      votes: nonNeg(i.votes), questions: nonNeg(i.questions), answered: nonNeg(i.answered), upvotes: nonNeg(i.upvotes),
    },
    alerts: {
      total: nonNeg(a.total), byKind: counts(a.byKind), paidChat: nonNeg(a.paidChat),
      tips: arr(a.tips).flatMap((x) => (isObj(x) && str(x.currency) ? [{ currency: str(x.currency, 8), total: nonNeg(x.total), count: nonNeg(x.count) }] : [])),
    },
  };
}

/** 0:05, 12:40, 1:02:03 from the start of the stream. */
export function clockOf(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

export const PLATFORM_NAMES: Record<string, string> = { youtube: 'YouTube', twitch: 'Twitch', facebook: 'Facebook', watch: 'Watch page', kick: 'Kick' };
export const platformName = (p: string): string => PLATFORM_NAMES[p] ?? (p ? p.charAt(0).toUpperCase() + p.slice(1) : 'Other');

const KIND_NAMES: Record<string, [string, string]> = {
  follow: ['follow', 'follows'], subscribe: ['subscription', 'subscriptions'], tip: ['tip', 'tips'], raid: ['raid', 'raids'], command: ['command', 'commands'],
};
export function kindLine(kind: string, n: number): string {
  const [one, many] = KIND_NAMES[kind] ?? [kind, kind];
  return `${n} ${n === 1 ? one : many}`;
}

/** "USD 15.00 from 2 tips"; Bits are counted, not money. */
export function tipLine(t: Tip): string {
  if (t.currency.toUpperCase() === 'BITS') return `${Math.round(t.total).toLocaleString('en-US')} Bits from ${t.count} cheer${t.count === 1 ? '' : 's'}`;
  let money = `${t.currency} ${t.total.toFixed(2)}`;
  try { money = new Intl.NumberFormat('en-US', { style: 'currency', currency: t.currency }).format(t.total); } catch { /* an unknown currency code keeps the plain form */ }
  return `${money} from ${t.count} ${t.count === 1 ? 'tip' : 'tips'}`;
}

/** "Lost 20 viewers at 1:00 (35 to 15)". */
export const dropLine = (d: DropOff): string => `Lost ${d.lost} viewer${d.lost === 1 ? '' : 's'} at ${clockOf(d.atSec)} (${d.from} to ${d.to})`;

/** What each section says when it has nothing to show. */
export const EMPTY = {
  viewers: 'No viewer numbers for this session. Cue counts viewers on its own watch page; YouTube and Twitch counts arrive once those accounts are connected.',
  live: 'Live now. Viewer numbers appear here when the stream ends.',
  chat: 'No chat was saved for this session. Stream chat is kept while a take records; watch-page chat is always kept.',
  interact: 'No polls or questions in this session.',
  alerts: 'No alerts or tips came in during this session.',
  aired: 'This session never went live, so there is no audience to report on yet.',
} as const;
