import type { AlertKind, DestEvent, DestState, FailReason, HealthSample, StreamFormat } from './types';

/**
 * The report saved with a session when its stream ends: how long each
 * destination was really live, how often it came back after a drop, and the
 * worst moments (the longest alerts, failures first). Built from the
 * monitor's state changes, so it says what happened, not what was planned.
 */

export interface DestTimeline {
  platform: string;
  host: string;
  format: StreamFormat;
  events: DestEvent[];
}

export interface AlertEpisode {
  kind: AlertKind;
  severity: 'warn' | 'fail';
  text: string;
  from: number;
  /** Null while it is still on (closed at the end of the stream). */
  to: number | null;
}

export interface RunStats { samples: number; fpsSum: number; minFps: number | null; kbpsSum: number; dropped: number; silentMs: number; lastAt: number | null }
export const NEW_STATS: RunStats = { samples: 0, fpsSum: 0, minFps: null, kbpsSum: 0, dropped: 0, silentMs: 0, lastAt: null };

export interface DestSummary {
  platform: string;
  host: string;
  format: StreamFormat;
  liveSec: number;
  reconnects: number;
  failures: number;
  endState: DestState;
  lastReason?: FailReason;
}

export interface WorstMoment { atSec: number; lengthSec: number; kind: AlertKind; severity: 'warn' | 'fail'; text: string }

export interface StreamReportData {
  startedAt: number;
  endedAt: number;
  durationSec: number;
  destinations: DestSummary[];
  worst: WorstMoment[];
  output: { avgFps: number | null; minFps: number | null; avgKbps: number | null; droppedFrames: number; silentSec: number } | null;
}

const SILENT_DB = -55;

/** Add one stream page reading to the run's totals. */
export function addSample(s: RunStats, x: HealthSample): RunStats {
  const gap = s.lastAt === null ? 0 : Math.min(10_000, Math.max(0, x.at - s.lastAt));
  return {
    samples: s.samples + 1,
    fpsSum: s.fpsSum + x.fps,
    minFps: s.minFps === null ? x.fps : Math.min(s.minFps, x.fps),
    kbpsSum: s.kbpsSum + x.kbps,
    dropped: s.dropped + Math.max(0, x.dropped),
    silentMs: s.silentMs + (x.levelDb < SILENT_DB ? gap : 0),
    lastAt: x.at,
  };
}

/** Seconds a destination spent live, from its state changes, up to `end`. */
export function liveSeconds(events: ReadonlyArray<DestEvent>, end: number): number {
  let ms = 0;
  events.forEach((e, i) => {
    if (e.state !== 'live') return;
    const until = Math.min(end, events[i + 1]?.at ?? end);
    ms += Math.max(0, until - e.at);
  });
  return Math.round(ms / 1000);
}

/** Times it came back live after it had been live before. */
export function reconnectCount(events: ReadonlyArray<DestEvent>): number {
  return Math.max(0, events.filter((e) => e.state === 'live').length - 1);
}

function summarize(d: DestTimeline, end: number): DestSummary {
  const lastFail = [...d.events].reverse().find((e) => e.state === 'failed');
  return {
    platform: d.platform, host: d.host, format: d.format,
    liveSec: liveSeconds(d.events, end),
    reconnects: reconnectCount(d.events),
    failures: d.events.filter((e) => e.state === 'failed').length,
    endState: d.events[d.events.length - 1]?.state ?? 'connecting',
    ...(lastFail?.reason ? { lastReason: lastFail.reason } : {}),
  };
}

/** The five worst moments: failures first, then the longest. */
export function worstMoments(episodes: ReadonlyArray<AlertEpisode>, startedAt: number, end: number): WorstMoment[] {
  return episodes
    .map((e) => ({ atSec: Math.max(0, Math.round((e.from - startedAt) / 1000)), lengthSec: Math.max(0, Math.round(((e.to ?? end) - e.from) / 1000)), kind: e.kind, severity: e.severity, text: e.text }))
    .sort((a, b) => (a.severity === b.severity ? b.lengthSec - a.lengthSec : a.severity === 'fail' ? -1 : 1))
    .slice(0, 5);
}

export function buildReport(input: { startedAt: number; endedAt: number; dests: ReadonlyArray<DestTimeline>; episodes: ReadonlyArray<AlertEpisode>; stats: RunStats }): StreamReportData {
  const { startedAt, endedAt, stats } = input;
  const avg = (sum: number) => (stats.samples ? Math.round((sum / stats.samples) * 10) / 10 : null);
  return {
    startedAt, endedAt,
    durationSec: Math.max(0, Math.round((endedAt - startedAt) / 1000)),
    destinations: input.dests.map((d) => summarize(d, endedAt)),
    worst: worstMoments(input.episodes, startedAt, endedAt),
    output: stats.samples ? { avgFps: avg(stats.fpsSum), minFps: stats.minFps, avgKbps: avg(stats.kbpsSum), droppedFrames: stats.dropped, silentSec: Math.round(stats.silentMs / 1000) } : null,
  };
}
