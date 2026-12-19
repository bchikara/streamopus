import { activeAlerts, NEW_ALERTS, statusLine, stepAlerts, type AlertState } from '../../utils/streamHealth/alerts';
import { NEW_STATS, addSample, liveSeconds, reconnectCount, type AlertEpisode, type RunStats } from '../../utils/streamHealth/report';
import { NEW_RETRY, type RetryState } from '../../utils/streamHealth/retry';
import { backupLine, type BackupMode } from '../../utils/streamHealth/backup';
import { delayLabel } from '../../utils/streamDelay';
import type { DestEvent, DestinationHealth, DestState, FailReason, HealthAlert, HealthSample, StatusLine, StreamFormat } from '../../utils/streamHealth/types';

/**
 * The in-memory state of each session's stream while it is live: one entry
 * per destination with its state changes, the stream page's readings (last
 * 5 minutes, per canvas), the alert gates and the episodes the report keeps.
 * One backend process owns a room's monitor; after a restart the monitor
 * adopts the running streams again (without their addresses, so automatic
 * retry waits for the next start).
 */

export const SAMPLE_WINDOW_MS = 5 * 60_000;

export interface DestRuntime {
  id: string;
  egressId: string;
  /** Its place in the addresses the egress was started with. */
  index: number;
  /** The push address, known only when this process started or changed the stream. Never sent out. */
  url: string | null;
  format: StreamFormat;
  platform: string;
  host: string;
  state: DestState;
  reason?: FailReason;
  text?: string;
  since: number;
  events: DestEvent[];
  retry: RetryState;
  /** Taken off the stream on purpose (Go live panel); no longer read. */
  removed?: boolean;
  /** How it is delivered (services/streamDelivery.ts): delay relay, backup server. */
  delivery: DestDelivery;
  /** When it last stopped being live (ms), for "Reconnected after 4 s". */
  downSince: number | null;
  lastLiveAt: number | null;
  /** The reconnect line, shown until `until`. */
  notice?: { text: string; until: number };
}

/** Per destination: its delay relay and backup server. `mainUrl` and `backupUrl` are push addresses, never sent out. */
export interface DestDelivery {
  delaySec: number;
  relayId: string | null;
  mainUrl: string | null;
  backupUrl: string | null;
  backupMode: BackupMode;
  /** 'backup': the backup-server output of a destination sent to both; shown inside its main row. */
  role: 'main' | 'backup';
  /** The id of the other output of the same destination ('both'). */
  pairId: string | null;
  onBackup: boolean;
}

export const PLAIN_DELIVERY: DestDelivery = { delaySec: 0, relayId: null, mainUrl: null, backupUrl: null, backupMode: 'off', role: 'main', pairId: null, onBackup: false };

/** `quality` is the setup's 720p/1080p, kept so a restarted destination streams at the same size. */
export interface EgressRuntime {
  egressId: string; format: StreamFormat; urls: string[] | null; done: boolean; reachable: boolean; checkedAt: number; quality?: '720p' | '1080p';
  /** Read once it ended: stopped by the host (Stop, End for everyone), or it ended by itself (a failure). */
  onPurpose?: boolean;
}

export interface OutputRuntime { samples: HealthSample[]; alerts: AlertState }

export interface RoomRuntime {
  room: string;
  startedAt: number;
  egresses: Map<string, EgressRuntime>;
  dests: Map<string, DestRuntime>;
  outputs: Map<StreamFormat, OutputRuntime>;
  episodes: AlertEpisode[];
  /** Episode index by alert key, while it is on. */
  open: Map<string, number>;
  stats: RunStats;
  timer: NodeJS.Timeout | null;
}

export interface StreamHealthSnapshot {
  sessionId: string;
  live: boolean;
  status: StatusLine;
  destinations: DestinationHealth[];
  outputs: Array<{ format: StreamFormat; samples: HealthSample[] }>;
  alerts: HealthAlert[];
  updatedAt: number;
}

const rooms = new Map<string, RoomRuntime>();

export function getRoom(room: string): RoomRuntime | undefined { return rooms.get(room); }
export function allRooms(): RoomRuntime[] { return [...rooms.values()]; }
export function dropRoom(room: string): void {
  const r = rooms.get(room);
  if (r?.timer) clearInterval(r.timer);
  rooms.delete(room);
}

export function roomFor(room: string, now: number): RoomRuntime {
  let r = rooms.get(room);
  if (!r) {
    r = { room, startedAt: now, egresses: new Map(), dests: new Map(), outputs: new Map(), episodes: [], open: new Map(), stats: NEW_STATS, timer: null };
    rooms.set(room, r);
  }
  return r;
}

export function newDest(egressId: string, index: number, url: string | null, format: StreamFormat, platform: string, host: string, now: number, delivery: DestDelivery = PLAIN_DELIVERY): DestRuntime {
  return {
    id: `${egressId}:${index}`, egressId, index, url, format, platform, host, state: 'connecting', since: now,
    events: [{ at: now, state: 'connecting' }], retry: { ...NEW_RETRY }, delivery: { ...delivery, mainUrl: delivery.mainUrl ?? url }, downSince: null, lastLiveAt: null,
  };
}

/** Move a destination to a new state; a change is kept as an event. */
export function setDestState(d: DestRuntime, state: DestState, now: number, reason?: FailReason, text?: string): boolean {
  const changed = d.state !== state || d.reason !== reason;
  d.text = text;
  if (!changed) return false;
  d.state = state;
  d.reason = reason;
  d.since = now;
  d.events.push({ at: now, state, ...(reason ? { reason } : {}) });
  return true;
}

/** Keep one stream page reading and update that canvas's alert gates. */
export function addReading(r: RoomRuntime, format: StreamFormat, sample: HealthSample): void {
  const out = r.outputs.get(format) ?? { samples: [], alerts: NEW_ALERTS };
  out.samples = [...out.samples.filter((s) => s.at > sample.at - SAMPLE_WINDOW_MS && s.at < sample.at), sample];
  const live = [...r.dests.values()].some((d) => d.format === format && d.state === 'live');
  out.alerts = stepAlerts(out.alerts, out.samples, live, sample.at);
  r.outputs.set(format, out);
  r.stats = addSample(r.stats, sample);
}

function destHealth(d: DestRuntime, now: number, pair?: DestRuntime): DestinationHealth {
  const dl = d.delivery;
  // Sent to both servers: the row is live while either is, and says which one carries it.
  const carried = pair && d.state !== 'live' && pair.state === 'live';
  const state = carried ? 'live' : d.state;
  const line = backupLine(dl.backupMode, Boolean(dl.backupUrl), dl.onBackup || Boolean(carried), Boolean(pair && pair.state !== 'live' && d.state === 'live'));
  const notice = d.notice && d.notice.until > now ? d.notice.text : undefined;
  const text = state === 'live' ? (notice ?? line ?? d.text) : d.text;
  return {
    id: d.id, format: d.format, platform: d.platform, host: d.host, state,
    ...(text ? { text } : {}),
    since: d.since, liveSec: liveSeconds(d.events, now), reconnects: reconnectCount(d.events),
    ...(d.retry.nextAt ? { retryAt: d.retry.nextAt } : {}),
    ...(dl.delaySec ? { delaySec: dl.delaySec, delayText: delayLabel(dl.delaySec) } : {}),
    ...(dl.onBackup || carried ? { onBackup: true } : {}),
    canRetry: state === 'failed' && d.url !== null,
  };
}

/** The rows: a backup-server output is shown inside its destination's row. */
export function destRows(r: RoomRuntime, now: number): DestinationHealth[] {
  return [...r.dests.values()].filter((d) => d.delivery.role === 'main' && !d.removed)
    .map((d) => destHealth(d, now, d.delivery.pairId ? r.dests.get(d.delivery.pairId) : undefined));
}

/** The alerts that are on now, across canvases (named by canvas when there are several). */
export function roomAlerts(r: RoomRuntime, dests: DestinationHealth[], now: number): Array<HealthAlert & { key: string }> {
  const several = r.outputs.size > 1;
  const label: Record<StreamFormat, string> = { landscape: '16:9', portrait: '9:16', square: '1:1' };
  const fromDests = activeAlerts(NEW_ALERTS, undefined, dests, now).map((a, i) => ({ ...a, key: `dest:${dests.filter((d) => d.state === 'failed')[i]?.id ?? i}` }));
  const fromOutputs = [...r.outputs.entries()].flatMap(([format, o]) => activeAlerts(o.alerts, o.samples[o.samples.length - 1], [], now)
    .map((a) => ({ ...a, key: `${a.kind}:${format}`, text: several ? `${label[format]}: ${a.text}` : a.text })));
  return [...fromDests, ...fromOutputs];
}

/** Open and close report episodes so they follow the alerts that are on. */
export function trackEpisodes(r: RoomRuntime, alerts: Array<HealthAlert & { key: string }>, now: number): void {
  const on = new Set(alerts.map((a) => a.key));
  for (const [key, i] of r.open) if (!on.has(key)) { r.episodes[i].to = now; r.open.delete(key); }
  for (const a of alerts) {
    if (r.open.has(a.key)) continue;
    r.open.set(a.key, r.episodes.length);
    r.episodes.push({ kind: a.kind, severity: a.severity, text: a.text, from: a.since, to: null });
  }
}

export function snapshotOf(r: RoomRuntime | undefined, sessionId: string, now: number): StreamHealthSnapshot {
  if (!r) return { sessionId, live: false, status: { tone: 'idle', text: 'Not live.' }, destinations: [], outputs: [], alerts: [], updatedAt: now };
  const destinations = destRows(r, now);
  const alerts = roomAlerts(r, destinations, now).map(({ key: _key, ...a }) => a);
  return {
    sessionId,
    live: destinations.some((d) => d.state === 'live'),
    status: statusLine(destinations, alerts),
    destinations,
    outputs: [...r.outputs.entries()].map(([format, o]) => ({ format, samples: o.samples.filter((s) => s.at > now - SAMPLE_WINDOW_MS) })),
    alerts,
    updatedAt: now,
  };
}
