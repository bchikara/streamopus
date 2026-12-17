/**
 * Stream health shapes shared by the monitor (services/streamHealth), the
 * pure rules beside this file, the REST/socket replies and the saved report.
 * Nothing here carries a stream address or key: a destination is named by its
 * platform and server name only.
 */

export type StreamFormat = 'landscape' | 'portrait' | 'square';

/** One destination's state: connecting, live, reconnecting, failed, or ended on purpose. */
export type DestState = 'connecting' | 'live' | 'reconnecting' | 'failed' | 'ended';

/** Why a destination failed, in the words the panel shows. */
export type FailReason = 'key' | 'refused' | 'network' | 'worker' | 'limit' | 'unknown';

/** A plain reading of one egress from LiveKit (EgressInfo), with times in ms. */
export interface EgressReading {
  egressId: string;
  /** EgressStatus: 0 starting, 1 active, 2 ending, 3 complete, 4 failed, 5 aborted, 6 limit reached. */
  status: number;
  error: string;
  results: ResultReading[];
}

/** One StreamInfo of an egress. `status`: 0 active, 1 finished, 2 failed. */
export interface ResultReading {
  url: string;
  status: number;
  error: string;
  startedAt: number;
  retries: number;
  lastRetryAt: number;
}

export interface DestReading {
  state: DestState;
  reason?: FailReason;
  /** The words for the panel (`reasonText`), when there is something to say. */
  text?: string;
}

/** A change of one destination's state, kept for the report. */
export interface DestEvent {
  at: number;
  state: DestState;
  reason?: FailReason;
}

/** One reading from the stream page (app/egress) every few seconds. */
export interface HealthSample {
  at: number;
  /** Frames the page painted per second. */
  fps: number;
  /** Picture and sound arriving at the stream page, kbit/s. */
  kbps: number;
  /** Loudest sound on the page over the interval, dBFS (-100 is silence). */
  levelDb: number;
  /** Frames that came late (over 1.5 frame times) during the interval. */
  dropped: number;
}

export type AlertKind = 'bitrate' | 'fps' | 'silence' | 'destination';

export interface HealthAlert {
  kind: AlertKind;
  /** 'fail' only for a destination that really failed; everything else is a calm 'warn'. */
  severity: 'warn' | 'fail';
  text: string;
  since: number;
}

export interface DestinationHealth {
  id: string;
  format: StreamFormat;
  platform: string;
  host: string;
  state: DestState;
  text?: string;
  /** When the current state began (ms). */
  since: number;
  liveSec: number;
  reconnects: number;
  /** A retry is waiting until this time (ms). */
  retryAt?: number;
  /** The server can try it again (it still knows the address). */
  canRetry: boolean;
  /** Stream delay (tracker stream-abr-delay-failover): seconds, and "Delayed by 30 s". */
  delaySec?: number;
  delayText?: string;
  /** The platform's backup server carries the stream now. */
  onBackup?: boolean;
}

export interface StatusLine {
  tone: 'idle' | 'ok' | 'warn' | 'fail';
  text: string;
}
