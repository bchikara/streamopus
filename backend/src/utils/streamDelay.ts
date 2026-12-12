/**
 * Stream delay rules (tracker stream-abr-delay-failover), pure so checks can
 * run them. A delayed destination is not pushed by LiveKit egress straight to
 * the platform: egress pushes it to Cue's own media server (MediaMTX, RTMP
 * only), and a relay with two ffmpeg stages delays it:
 *
 *   1. buffer: reads the path from MediaMTX and writes 2 s HLS segments to a
 *      local folder (stream copy, no re-encode), keeping a little more than
 *      the delay on disk;
 *   2. send: waits until the folder holds the delay, then reads the playlist
 *      that many seconds behind its live end at real-time pace (`-re`) and
 *      pushes it to the platform (stream copy).
 *
 * The send stage stays the same distance behind for the whole show; when the
 * show ends the buffer stage closes its playlist and the send stage plays out
 * what is left, so viewers still get the last seconds. Chosen over LiveKit
 * (egress has no delay setting) and over MediaMTX's own HLS (it drops the
 * buffer the moment the publisher leaves, cutting the end of the show).
 */

export const MAX_DELAY_SEC = 120;
/** What the setup editor offers (any whole second 0-120 is accepted). */
export const DELAY_CHOICES: ReadonlyArray<number> = [0, 5, 10, 15, 30, 45, 60, 90, 120];
/** The buffer stage's segment length, seconds (egress keyframes are 2 s apart). */
export const SEGMENT_SEC = 2;

/** A delay in whole seconds, 0-120; anything else is 0 (no delay). */
export function clampDelay(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(MAX_DELAY_SEC, Math.round(n));
}

/** The words on a delayed destination: "Delayed by 30 s", "Delayed by 2 min". */
export function delayLabel(sec: number): string {
  if (sec <= 0) return '';
  if (sec >= 60 && sec % 60 === 0) return `Delayed by ${sec / 60} min`;
  return `Delayed by ${sec} s`;
}

/** Segments the buffer keeps on disk: the delay plus a margin, so a short platform drop can resume at the same distance. */
export function listSizeFor(delaySec: number): number {
  return Math.ceil(delaySec / SEGMENT_SEC) + 10;
}

export interface Playlist {
  /** EXTINF durations, oldest first. */
  durations: number[];
  /** The buffer stage finished this playlist (#EXT-X-ENDLIST). */
  ended: boolean;
}

/** Reads the segment durations of an HLS media playlist. */
export function parsePlaylist(text: string): Playlist {
  const durations: number[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^#EXTINF:([0-9.]+)/.exec(line.trim());
    if (m) durations.push(Number(m[1]));
  }
  return { durations, ended: /#EXT-X-ENDLIST/.test(text) };
}

export const buffered = (p: Playlist): number => p.durations.reduce((s, d) => s + d, 0);

/**
 * Where the send stage starts, as ffmpeg's `-live_start_index` (negative:
 * that many segments before the live end): the fewest last segments that hold
 * the delay. `first` is the opening start of the show, which waits until the
 * whole delay is buffered (null: not yet). A later start (after a platform
 * drop, or the next piece after the source reconnected) takes what is there.
 */
export function startIndex(p: Playlist, delaySec: number, first: boolean): number | null {
  const n = p.durations.length;
  if (n === 0) return p.ended ? 0 : null;
  if (first && !p.ended && buffered(p) < delaySec - SEGMENT_SEC / 2) return null;
  // The segment being written at the live end adds about half a segment on average.
  const target = Math.max(0, delaySec - SEGMENT_SEC / 2);
  let sum = 0;
  for (let k = 1; k <= n; k++) {
    sum += p.durations[n - k];
    if (sum >= target) return -k;
  }
  return 0;
}

/** ffmpeg arguments of the buffer stage. `pullUrl` carries the read login and is never logged. */
export function bufferArgs(pullUrl: string, playlistPath: string, segmentPattern: string, delaySec: number): string[] {
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-rw_timeout', '15000000',
    '-i', pullUrl, '-c', 'copy', '-f', 'hls', '-hls_time', String(SEGMENT_SEC),
    '-hls_list_size', String(listSizeFor(delaySec)), '-hls_flags', 'delete_segments',
    '-hls_segment_filename', segmentPattern, playlistPath,
  ];
}

/** A push target as the send stage gets it (services/streamDelay/target.ts): the pinned address and the RTMP names. */
export interface SendTarget { url: string; tcUrl?: string; app?: string; playpath?: string }

const rtmpOptions = (t: SendTarget): Array<[string, string]> =>
  t.tcUrl ? [['rtmp_tcurl', t.tcUrl], ['rtmp_app', t.app ?? ''], ['rtmp_playpath', t.playpath ?? '']] : [];

/**
 * ffmpeg arguments of the send stage: one push. A pinned target carries the
 * platform's own names as RTMP options, so ffmpeg never looks a name up
 * itself. (ffmpeg's tee muxer cannot carry those per-output RTMP options, so
 * a delayed destination uses its backup server for failover only, never
 * "send to both".)
 */
export function sendArgs(playlistPath: string, start: number, t: SendTarget): string[] {
  const head = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-live_start_index', String(start), '-re', '-i', playlistPath, '-c', 'copy', '-map', '0'];
  return [...head, ...rtmpOptions(t).flatMap(([k, v]) => [`-${k}`, v]), '-f', 'flv', t.url];
}

/** How long the buffer stage may wait for the stream to (re)appear on the media server before the relay plays out and ends. */
export const SOURCE_WAIT_FIRST_MS = 90_000;
export const SOURCE_WAIT_AGAIN_MS = 30_000;
/** Waits between buffer stage starts while the stream is not there yet. */
export function bufferRetryMs(attempt: number): number {
  return Math.min(5_000, 1_000 * 2 ** Math.max(0, attempt));
}
