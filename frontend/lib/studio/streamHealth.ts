/**
 * The studio's view of stream health (backend services/streamHealth): the
 * reply and `stream-health` push parsed defensively, a sparkline path, the
 * guests' connection summary, and the stream page's own frame and sound
 * meter. Pure, so it runs in the checks without a browser.
 */

export type DestState = 'connecting' | 'live' | 'reconnecting' | 'failed' | 'ended';
export type StreamFormat = 'landscape' | 'portrait' | 'square';

export interface HealthSample { at: number; fps: number; kbps: number; levelDb: number; dropped: number }
export interface DestinationHealth {
  id: string; format: StreamFormat; platform: string; host: string; state: DestState; text?: string;
  since: number; liveSec: number; reconnects: number; retryAt?: number; canRetry: boolean;
  /** Stream delay: "Delayed by 30 s" (tracker stream-abr-delay-failover). */
  delayText?: string;
  /** The platform's backup server carries it now. */
  onBackup?: boolean;
}
export interface HealthAlert { kind: 'bitrate' | 'fps' | 'silence' | 'destination'; severity: 'warn' | 'fail'; text: string; since: number }
export interface StreamHealth {
  sessionId: string;
  live: boolean;
  status: { tone: 'idle' | 'ok' | 'warn' | 'fail'; text: string };
  destinations: DestinationHealth[];
  outputs: Array<{ format: StreamFormat; samples: HealthSample[] }>;
  alerts: HealthAlert[];
  updatedAt: number;
}

const STATES: ReadonlyArray<DestState> = ['connecting', 'live', 'reconnecting', 'failed', 'ended'];
const TONES = ['idle', 'ok', 'warn', 'fail'] as const;
const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const n = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const fmt = (v: unknown): StreamFormat => (v === 'portrait' || v === 'square' ? v : 'landscape');

function dest(v: unknown): DestinationHealth | null {
  if (!isObj(v) || typeof v.id !== 'string') return null;
  const state = STATES.find((s) => s === v.state) ?? 'connecting';
  return {
    id: v.id, format: fmt(v.format), platform: str(v.platform) || 'Custom', host: str(v.host), state,
    ...(typeof v.text === 'string' ? { text: v.text } : {}),
    since: n(v.since), liveSec: n(v.liveSec), reconnects: n(v.reconnects),
    ...(typeof v.retryAt === 'number' ? { retryAt: v.retryAt } : {}),
    ...(typeof v.delayText === 'string' && v.delayText ? { delayText: v.delayText } : {}),
    ...(v.onBackup === true ? { onBackup: true } : {}),
    canRetry: v.canRetry === true,
  };
}

function samples(v: unknown): HealthSample[] {
  return Array.isArray(v) ? v.filter(isObj).map((s) => ({ at: n(s.at), fps: n(s.fps), kbps: n(s.kbps), levelDb: n(s.levelDb, -100), dropped: n(s.dropped) })) : [];
}

/** The `health` of GET /api/livekit/egress/health, or a `stream-health` push. Null when it is not one. */
export function parseHealth(raw: unknown): StreamHealth | null {
  if (!isObj(raw) || typeof raw.sessionId !== 'string') return null;
  const st = isObj(raw.status) ? raw.status : {};
  return {
    sessionId: raw.sessionId,
    live: raw.live === true,
    status: { tone: TONES.find((x) => x === st.tone) ?? 'idle', text: str(st.text) || 'Not live.' },
    destinations: Array.isArray(raw.destinations) ? raw.destinations.map(dest).filter((d): d is DestinationHealth => d !== null) : [],
    outputs: Array.isArray(raw.outputs) ? raw.outputs.filter(isObj).map((o) => ({ format: fmt(o.format), samples: samples(o.samples) })) : [],
    alerts: Array.isArray(raw.alerts) ? raw.alerts.filter(isObj).map((a) => ({
      kind: a.kind === 'bitrate' || a.kind === 'fps' || a.kind === 'silence' ? a.kind : 'destination',
      severity: a.severity === 'fail' ? 'fail' : 'warn', text: str(a.text), since: n(a.since),
    })) : [],
    updatedAt: n(raw.updatedAt),
  };
}

export const STATE_LABEL: Record<DestState, string> = { connecting: 'Connecting', live: 'Live', reconnecting: 'Reconnecting', failed: 'Failed', ended: 'Ended' };

/**
 * An SVG path for a sparkline over the last `windowMs`, `w` by `h`. Times
 * place the points, so a gap in readings shows as a straight run. Empty with
 * fewer than two points.
 */
export function sparkPath(points: ReadonlyArray<{ at: number; v: number }>, now: number, windowMs: number, w: number, h: number, range?: { min: number; max: number }): string {
  const pts = points.filter((p) => p.at >= now - windowMs && p.at <= now);
  if (pts.length < 2) return '';
  const lo = range?.min ?? Math.min(...pts.map((p) => p.v));
  const hi = range?.max ?? Math.max(...pts.map((p) => p.v));
  const span = hi - lo || 1;
  const x = (at: number) => Math.round(((at - (now - windowMs)) / windowMs) * w * 10) / 10;
  const y = (v: number) => Math.round((h - ((Math.min(hi, Math.max(lo, v)) - lo) / span) * h) * 10) / 10;
  return pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.at)} ${y(p.v)}`).join(' ');
}

export type Quality = 'excellent' | 'good' | 'fair' | 'poor' | 'disconnected' | undefined;
export interface GuestRow { id: string; name: string; label: 'Steady' | 'Choppy' | 'Lost' | 'Checking'; tone: 'ok' | 'warn' | 'fail' }

function rowOf(id: string, name: string, q: Quality): GuestRow {
  if (q === 'excellent' || q === 'good') return { id, name, label: 'Steady', tone: 'ok' };
  if (q === 'fair' || q === 'poor') return { id, name, label: 'Choppy', tone: 'warn' };
  if (q === 'disconnected') return { id, name, label: 'Lost', tone: 'fail' };
  return { id, name, label: 'Checking', tone: 'ok' };
}

/** Who is choppy: one line and a row per guest, the choppiest first. */
export function guestSummary(people: ReadonlyArray<{ id: string; name: string; quality: Quality }>): { line: string; rows: GuestRow[] } {
  const order = { fail: 0, warn: 1, ok: 2 } as const;
  const rows = people.map((p) => rowOf(p.id, p.name, p.quality)).sort((a, b) => order[a.tone] - order[b.tone]);
  if (rows.length === 0) return { line: 'No guests in the studio.', rows };
  const choppy = rows.filter((r) => r.label === 'Choppy' || r.label === 'Lost').map((r) => r.name);
  if (choppy.length === 0) return { line: rows.length === 1 ? `${rows[0].name} is steady.` : 'Every guest is steady.', rows };
  const names = choppy.length <= 2 ? choppy.join(' and ') : `${choppy.slice(0, 2).join(', ')} and ${choppy.length - 2} more`;
  return { line: `${names} ${choppy.length === 1 ? 'is' : 'are'} choppy.`, rows };
}

/** Frames painted per second and late frames (over 1.5 frame times at `targetFps`), from frame gaps in ms over `spanMs`. */
export function frameMeter(gaps: ReadonlyArray<number>, spanMs: number, targetFps = 30): { fps: number; dropped: number } {
  if (spanMs <= 0) return { fps: 0, dropped: 0 };
  const frame = 1000 / targetFps;
  const dropped = gaps.reduce((d, g) => d + (g > frame * 1.5 ? Math.max(1, Math.round(g / frame) - 1) : 0), 0);
  return { fps: Math.round((gaps.length / spanMs) * 10_000) / 10, dropped };
}

/** dBFS of a time-domain buffer (values -1..1); -100 for silence. */
export function levelDb(buf: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  const rms = buf.length ? Math.sqrt(sum / buf.length) : 0;
  return rms > 0 ? Math.max(-100, Math.round(20 * Math.log10(rms) * 10) / 10) : -100;
}

/** "12 min", "1 h 4 min", "40 s". */
export function spoken(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}
