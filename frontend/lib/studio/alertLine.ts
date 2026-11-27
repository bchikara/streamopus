import { ALERT_KINDS, type AlertEventView, type AlertKind } from '../stage/alerts';

/** The studio's alert line as the server sends it (backend services/alerts/alertQueue.ts AlertsSnapshot), shape-checked. Pure. */

export interface AlertLineEvent extends AlertEventView { id: string; at: number }
export interface AlertLine { paused: boolean; playing: { id: string; event: AlertLineEvent; ms: number; startedAt: number } | null; waiting: AlertLineEvent[]; recent: AlertLineEvent[] }
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function readEvent(v: unknown): AlertLineEvent | null {
  if (!isObj(v) || typeof v.id !== 'string' || typeof v.name !== 'string' || !ALERT_KINDS.includes(v.kind as AlertKind)) return null;
  return v as unknown as AlertLineEvent;
}

/** The server's snapshot, shape-checked. */
export function readLine(raw: unknown): AlertLine | null {
  if (!isObj(raw)) return null;
  const list = (v: unknown) => (Array.isArray(v) ? v.map(readEvent).filter((e): e is AlertLineEvent => e !== null) : []);
  const p = isObj(raw.playing) ? raw.playing : null;
  const ev = p ? readEvent(p.event) : null;
  return {
    paused: raw.paused === true,
    playing: p && ev && typeof p.id === 'string' ? { id: p.id, event: ev, ms: Number(p.ms) || 0, startedAt: Number(p.startedAt) || 0 } : null,
    waiting: list(raw.waiting),
    recent: list(raw.recent),
  };
}

