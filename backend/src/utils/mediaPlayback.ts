/**
 * A clip played into the live show (vMix/OBS media source, StreamYard's
 * "play a video"): one file at a time, with play, pause, seek, loop and
 * volume. The server owns the clock: while playing, `anchorAt` is the server
 * time at which the clip's position 0 would have played, so every renderer
 * (the stream page, the program recording, the studio's previews) works out
 * the same position at the same moment without asking the host's browser.
 * Stored inside the show state (utils/showState.ts `media`) so it travels
 * with the stage state and the room metadata. Pure: the server clock comes
 * in as `now`. Mirrored to the frontend in lib/stage/playback.ts.
 */

export type MediaKind = 'video' | 'audio';
/** Full: the clip fills the canvas over the scene. Corner: a picture in picture, top right. */
export type MediaDisplay = 'full' | 'corner';

export interface PlaybackItem {
  id: string;
  name: string;
  kind: MediaKind;
  /** What renderers load: a public scene asset (/api/setups/assets/...) or this session's file route. */
  src: string;
  /** 0 when unknown: the clip then plays until paused and never loops. */
  durationMs: number;
  /** Where the bytes live: `asset:<file>` or `track:<trackId>` (services/playbackControl.ts). */
  ref: string;
}

export interface MediaPlayback {
  item: PlaybackItem | null;
  playing: boolean;
  /** Server time of position 0 while playing; null while paused. */
  anchorAt: number | null;
  /** Position while paused, in ms. */
  positionMs: number;
  loop: boolean;
  /** 0 to 1. */
  volume: number;
  display: MediaDisplay;
  /** Who changed it last (user id). */
  by: string;
  /** Lowered under the voices while anyone on stage talks (frontend lib/audio/liveDuck.ts). On for sound clips when loaded. */
  duck: boolean;
}

export type MediaOp =
  | { op: 'load'; item: PlaybackItem; play: boolean }
  | { op: 'play' }
  | { op: 'pause' }
  | { op: 'seek'; ms: number }
  | { op: 'loop'; on: boolean }
  | { op: 'volume'; value: number }
  | { op: 'display'; mode: MediaDisplay }
  | { op: 'duck'; on: boolean }
  | { op: 'stop' };

export type MediaAction = MediaOp & { by: string };

/** What a request asks to load, before the server has looked the file up. */
export type LoadRequest =
  | { op: 'load'; from: 'asset'; src: string; name: string; durationMs: number; play: boolean }
  | { op: 'load'; from: 'show'; recordingId: string; play: boolean };
export type PlaybackRequest = Exclude<MediaOp, { op: 'load' }> | LoadRequest;

export const MEDIA_LIMITS = { name: 120, maxDurationMs: 6 * 60 * 60 * 1000 } as const;

export const NO_MEDIA: MediaPlayback = { item: null, playing: false, anchorAt: null, positionMs: 0, loop: false, volume: 1, display: 'full', by: '', duck: false };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Scene media the stream renderer may load: Cue's own unguessable asset names only (controllers/setupAssetController.ts SERVED). */
const ASSET = /^\/api\/setups\/assets\/([0-9a-f-]{36}\.(mp4|webm)|s-[0-9a-f-]{36}\.(mp3|wav|m4a|ogg|aac))$/;
/** This session's file route for a show file (controllers/playbackController.ts). */
const SESSION_FILE = /^\/api\/sessions\/[0-9a-f]{24}\/playback\/file\/[0-9a-f]{12,32}$/;

export const isPlayableSrc = (src: string): boolean => ASSET.test(src) || SESSION_FILE.test(src);

/** The asset's file name and kind, or null when the path is not a playable scene asset. */
export function assetFile(src: string): { file: string; kind: MediaKind } | null {
  const m = ASSET.exec(src);
  if (!m) return null;
  return { file: m[1], kind: m[2] ? 'video' : 'audio' };
}

function readItem(raw: unknown): PlaybackItem | null {
  if (!isObj(raw)) return null;
  const src = typeof raw.src === 'string' ? raw.src : '';
  const id = text(raw.id, 32);
  if (!id || !isPlayableSrc(src)) return null;
  return {
    id, src, name: text(raw.name, MEDIA_LIMITS.name) || 'Clip', kind: raw.kind === 'audio' ? 'audio' : 'video',
    durationMs: clamp(Math.round(finite(raw.durationMs) ?? 0), 0, MEDIA_LIMITS.maxDurationMs), ref: text(raw.ref, 80),
  };
}

/** Whatever is stored (older docs, partial writes) as a full state; null when nothing was ever played. */
export function normalizeMedia(raw: unknown): MediaPlayback | null {
  if (!isObj(raw)) return null;
  const item = readItem(raw.item);
  const anchorAt = finite(raw.anchorAt);
  const playing = Boolean(item) && raw.playing === true && anchorAt !== null;
  return {
    item, playing, anchorAt: playing ? anchorAt : null,
    positionMs: clamp(Math.round(finite(raw.positionMs) ?? 0), 0, item?.durationMs || MEDIA_LIMITS.maxDurationMs),
    loop: raw.loop === true, volume: clamp(finite(raw.volume) ?? 1, 0, 1), display: raw.display === 'corner' ? 'corner' : 'full', by: text(raw.by, 40),
    duck: raw.duck === true,
  };
}

/** Where the clip is at server time `now`, in ms. A clip that ran out without looping rests on its end. */
export function positionAt(m: MediaPlayback, now: number): number {
  const d = m.item?.durationMs ?? 0;
  if (!m.item) return 0;
  if (!m.playing || m.anchorAt === null) return d > 0 ? clamp(m.positionMs, 0, d) : Math.max(0, m.positionMs);
  const elapsed = Math.max(0, now - m.anchorAt);
  if (d <= 0) return elapsed;
  return m.loop ? elapsed % d : Math.min(elapsed, d);
}

/** Played to its end without looping: renderers take it off screen. */
export function hasEnded(m: MediaPlayback, now: number): boolean {
  const d = m.item?.durationMs ?? 0;
  return Boolean(m.item) && m.playing && !m.loop && d > 0 && m.anchorAt !== null && now - m.anchorAt >= d;
}

export type MediaResult = { ok: true; media: MediaPlayback } | { ok: false; message: string };

/** Playing from `pos` at `now`. */
const runningFrom = (m: MediaPlayback, pos: number, now: number): MediaPlayback => ({ ...m, playing: true, anchorAt: now - pos, positionMs: pos });
const restingAt = (m: MediaPlayback, pos: number): MediaPlayback => ({ ...m, playing: false, anchorAt: null, positionMs: pos });

/** Applies one action at server time `now`. */
export function reduceMedia(prevRaw: MediaPlayback | null, action: MediaAction, now: number): MediaResult {
  const prev = { ...(prevRaw ?? NO_MEDIA), by: action.by };
  if (action.op === 'load') {
    // A sound clip is usually music under the talk, so it ducks; a video is the content and does not.
    const loaded = { ...prev, item: action.item, duck: action.item.kind === 'audio' };
    return { ok: true, media: action.play ? runningFrom(loaded, 0, now) : restingAt(loaded, 0) };
  }
  if (action.op === 'stop') return { ok: true, media: { ...restingAt(prev, 0), item: null } };
  if (action.op === 'volume') return { ok: true, media: { ...prev, volume: clamp(action.value, 0, 1) } };
  if (action.op === 'display') return { ok: true, media: { ...prev, display: action.mode } };
  if (action.op === 'duck') return { ok: true, media: { ...prev, duck: action.on } };
  if (!prev.item) return { ok: false, message: 'Pick a clip first.' };
  const d = prev.item.durationMs;
  const pos = positionAt(prev, now);
  switch (action.op) {
    case 'play': {
      if (prev.playing && !hasEnded(prev, now)) return { ok: true, media: prev };
      // Play on a clip that reached its end starts it again, like every player.
      const from = d > 0 && pos >= d ? 0 : pos;
      return { ok: true, media: runningFrom(prev, from, now) };
    }
    case 'pause':
      return { ok: true, media: prev.playing ? restingAt(prev, pos) : prev };
    case 'seek': {
      const to = clamp(action.ms, 0, d > 0 ? d : MEDIA_LIMITS.maxDurationMs);
      return { ok: true, media: prev.playing ? runningFrom(prev, to, now) : restingAt(prev, to) };
    }
    case 'loop': {
      // Re-anchored where it is now, so turning loop off mid-pass carries on from the same frame.
      const next = { ...prev, loop: action.on };
      return { ok: true, media: prev.playing && !hasEnded(prev, now) ? runningFrom(next, pos, now) : next };
    }
  }
}

type Parsed = { ok: true; request: PlaybackRequest } | { ok: false; message: string };

function parseLoad(b: Record<string, unknown>): Parsed {
  const play = b.play !== false;
  if (b.from === 'show') {
    return typeof b.recordingId === 'string' && /^[0-9a-f]{24}$/.test(b.recordingId)
      ? { ok: true, request: { op: 'load', from: 'show', recordingId: b.recordingId, play } }
      : { ok: false, message: 'Pick a file of this show.' };
  }
  const src = typeof b.src === 'string' ? b.src : '';
  if (!assetFile(src)) return { ok: false, message: 'That file cannot be played into the show. Upload a video or sound file.' };
  const durationMs = finite(b.durationMs);
  if (b.durationMs !== undefined && durationMs === null) return { ok: false, message: 'Length must be a number.' };
  return { ok: true, request: { op: 'load', from: 'asset', src, name: text(b.name, MEDIA_LIMITS.name) || 'Clip', durationMs: clamp(Math.round(durationMs ?? 0), 0, MEDIA_LIMITS.maxDurationMs), play } };
}

/** Validates a request body into one playback request. Unknown fields are ignored. */
export function parsePlaybackRequest(body: unknown): Parsed {
  if (!isObj(body)) return { ok: false, message: 'Send one playback action.' };
  switch (body.op) {
    case 'load': return parseLoad(body);
    case 'play': case 'pause': case 'stop': return { ok: true, request: { op: body.op } };
    case 'seek': {
      const ms = finite(body.ms);
      return ms === null ? { ok: false, message: 'Seek needs a time in ms.' } : { ok: true, request: { op: 'seek', ms } };
    }
    case 'loop':
      return typeof body.on === 'boolean' ? { ok: true, request: { op: 'loop', on: body.on } } : { ok: false, message: 'Loop must be on or off.' };
    case 'volume': {
      const value = finite(body.value);
      return value === null ? { ok: false, message: 'Volume must be a number from 0 to 1.' } : { ok: true, request: { op: 'volume', value } };
    }
    case 'duck':
      return typeof body.on === 'boolean' ? { ok: true, request: { op: 'duck', on: body.on } } : { ok: false, message: 'Ducking must be on or off.' };
    case 'display':
      return body.mode === 'full' || body.mode === 'corner' ? { ok: true, request: { op: 'display', mode: body.mode } } : { ok: false, message: 'Show it full screen or in the corner.' };
    default:
      return { ok: false, message: 'Unknown playback action.' };
  }
}

export type PlaybackRole = 'host' | 'producer' | 'guest' | null;

/** The host and producers run playback; guests and strangers cannot (same rule as the Show panel). */
export const canControlPlayback = (role: PlaybackRole): boolean => role === 'host' || role === 'producer';
