/**
 * The session's stream as the server sees it (GET /api/livekit/egress/list and
 * the `live-state` push, backend services/liveStreams.ts). The Go live panel
 * and the live chip derive from this instead of their own memory, so a page
 * refresh, a second tab or a producer still sees the running stream and can
 * stop it.
 */

export type StreamFormat = 'landscape' | 'portrait' | 'square';

export interface ServerStream {
  egressId: string;
  active: boolean;
  starting?: boolean;
  destinations: number;
  failing: number;
  error?: string;
  format?: StreamFormat;
  targets?: Array<{ host: string; failing: boolean }>;
  /** Platform names only (YouTube, Twitch), for the status line. */
  platforms?: string[];
  /** When the stream started, ms since epoch. */
  startedAt?: number;
}

export interface LiveBody {
  /** A guest's answer: only { live }. */
  guestView: boolean;
  live: boolean;
  streams: ServerStream[];
}

const FORMATS: readonly StreamFormat[] = ['landscape', 'portrait', 'square'];

function readStream(raw: unknown): ServerStream | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  if (typeof s.egressId !== 'string' || !s.egressId) return null;
  const format = FORMATS.find((f) => f === s.format);
  const targets = Array.isArray(s.targets)
    ? s.targets.flatMap((t: unknown) => {
      const x = t as { host?: unknown; failing?: unknown } | null;
      return x && typeof x.host === 'string' ? [{ host: x.host, failing: x.failing === true }] : [];
    })
    : undefined;
  return {
    egressId: s.egressId, active: s.active === true, starting: s.starting === true,
    destinations: typeof s.destinations === 'number' ? s.destinations : 0,
    failing: typeof s.failing === 'number' ? s.failing : 0,
    ...(typeof s.error === 'string' && s.error ? { error: s.error } : {}),
    ...(format ? { format } : {}),
    ...(targets ? { targets } : {}),
    ...(Array.isArray(s.platforms) ? { platforms: s.platforms.filter((x): x is string => typeof x === 'string') } : {}),
    ...(typeof s.startedAt === 'number' && Number.isFinite(s.startedAt) ? { startedAt: s.startedAt } : {}),
  };
}

/** Reads a list answer or a push: guests get { live }, the crew { streams }. */
export function parseLiveBody(body: unknown): LiveBody {
  const b = (body && typeof body === 'object' ? body : {}) as { live?: unknown; streams?: unknown };
  if (typeof b.live === 'boolean') return { guestView: true, live: b.live, streams: [] };
  const streams = Array.isArray(b.streams) ? b.streams.map(readStream).filter((s): s is ServerStream => s !== null) : [];
  return { guestView: false, live: streams.some((s) => s.active), streams };
}

/** Streams that are going out or about to (LiveKit accepted them); an ended one is not listed at all. */
export function runningStreams(streams: ReadonlyArray<ServerStream>): ServerStream[] {
  return streams.filter((s) => s.active || s.starting === true);
}

export interface ServerRow {
  egressId: string;
  format: StreamFormat;
  platform: string;
  host: string;
  status: 'live' | 'connecting' | 'error';
}

/** Which preset platform a server name belongs to (presets: platform to its RTMP address); 'custom' otherwise. */
export function platformOfHost(host: string, presets: Readonly<Record<string, string>>): string {
  const h = host.toLowerCase();
  for (const [platform, url] of Object.entries(presets)) {
    const m = /^[a-z]+:\/\/([^/:?#]+)/i.exec(url);
    const preset = m?.[1].toLowerCase();
    if (!preset) continue;
    // youtube a.rtmp / b.rtmp, facebook live-api-s: compare the registrable tail.
    const tail = preset.split('.').slice(-2).join('.');
    if (h === preset || h.endsWith(`.${tail}`) || h === tail) return platform;
  }
  return 'custom';
}

export interface ServerLive {
  streaming: boolean;
  egressIds: Partial<Record<StreamFormat, string>>;
  rows: ServerRow[];
}

/** What the Go live panel shows when it opens on a stream it did not start (refresh, producer, other tab). */
export function liveFromServer(streams: ReadonlyArray<ServerStream>, presets: Readonly<Record<string, string>>): ServerLive {
  const running = runningStreams(streams);
  const egressIds: Partial<Record<StreamFormat, string>> = {};
  const rows: ServerRow[] = [];
  for (const s of running) {
    const format = s.format ?? 'landscape';
    egressIds[format] = egressIds[format] ?? s.egressId;
    for (const t of s.targets ?? []) {
      rows.push({ egressId: s.egressId, format, platform: platformOfHost(t.host, presets), host: t.host, status: t.failing ? 'error' : s.active ? 'live' : 'connecting' });
    }
  }
  return { streaming: running.length > 0, egressIds, rows };
}

/**
 * Streams the panel holds that have ended: seen running on the server before
 * and no longer listed. A stream the server has not listed yet (just started,
 * no destination result) is not ended.
 */
export function endedStreams(localIds: ReadonlyArray<string>, seen: ReadonlySet<string>, serverIds: ReadonlyArray<string>): string[] {
  const now = new Set(serverIds);
  return localIds.filter((id) => seen.has(id) && !now.has(id));
}
