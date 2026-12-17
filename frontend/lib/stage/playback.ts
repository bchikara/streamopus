import type { Layer, Scene } from './scene';

/**
 * A clip played into the live show, as every renderer reads it (mirrors
 * backend utils/mediaPlayback.ts). The server owns the clock: while playing,
 * `anchorAt` is the server time of the clip's position 0, so the stream page,
 * the program recording and the studio previews all show the same frame at
 * the same moment, with no help from the host's browser.
 *
 * Sound reaches the room as one LiveKit track the host's browser publishes,
 * named `media:playback`. The stream renderer plays the file itself and never
 * subscribes to that track (the stream would hear it twice), and nobody's own
 * recording takes it: each person records only their camera, mic and screen.
 */

export type MediaKind = 'video' | 'audio';
export type MediaDisplay = 'full' | 'corner';
export interface PlaybackItem { id: string; name: string; kind: MediaKind; src: string; durationMs: number; ref: string }
export interface MediaPlayback {
  item: PlaybackItem | null; playing: boolean; anchorAt: number | null; positionMs: number;
  loop: boolean; volume: number; display: MediaDisplay; by: string;
  /** Lowered under the voices while anyone on stage talks (lib/audio/liveDuck.ts). */
  duck: boolean;
}

/** The room track that carries a clip's sound to the people in the studio. */
export const MEDIA_TRACK_NAME = 'media:playback';
export const isMediaTrackName = (name: string | undefined): boolean => typeof name === 'string' && name.startsWith('media:');
/**
 * The soundboard's room track (components/studio/sidebars/useBoardAudio.ts): already faded and ducked by the
 * browser that plays it, so unlike the clip's track the stream renderer takes it as it is, from the host or a producer.
 */
export const BOARD_TRACK_NAME = 'media:board';
/**
 * A producer's typed line read by an AI voice (components/studio/voice/useLiveTts.ts): sent like the
 * soundboard, by the host or a producer only, and taken by the stream renderer at the soundboard's level.
 * Speech, not music, so a finished show with "Keep music out" still has it.
 */
export const TTS_TRACK_NAME = 'media:tts';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** The clip from the show state; the server already cleaned it, so this checks the shape and fills gaps. */
export function readMedia(raw: unknown): MediaPlayback | null {
  if (!isObj(raw)) return null;
  const it = isObj(raw.item) && typeof raw.item.src === 'string' && typeof raw.item.id === 'string' ? raw.item : null;
  const item: PlaybackItem | null = it ? { id: String(it.id), name: String(it.name ?? 'Clip'), kind: it.kind === 'audio' ? 'audio' : 'video', src: String(it.src), durationMs: Math.max(0, num(it.durationMs, 0)), ref: String(it.ref ?? '') } : null;
  const anchorAt = typeof raw.anchorAt === 'number' && Number.isFinite(raw.anchorAt) ? raw.anchorAt : null;
  const playing = Boolean(item) && raw.playing === true && anchorAt !== null;
  return { item, playing, anchorAt: playing ? anchorAt : null, positionMs: Math.max(0, num(raw.positionMs, 0)), loop: raw.loop === true, volume: Math.min(1, Math.max(0, num(raw.volume, 1))), display: raw.display === 'corner' ? 'corner' : 'full', by: String(raw.by ?? ''), duck: raw.duck === true };
}

/** Where the clip is at server time `serverNow`, in ms (same rule as the server). */
export function positionAt(m: MediaPlayback, serverNow: number): number {
  const d = m.item?.durationMs ?? 0;
  if (!m.item) return 0;
  if (!m.playing || m.anchorAt === null) return d > 0 ? Math.min(d, Math.max(0, m.positionMs)) : Math.max(0, m.positionMs);
  const elapsed = Math.max(0, serverNow - m.anchorAt);
  if (d <= 0) return elapsed;
  return m.loop ? elapsed % d : Math.min(elapsed, d);
}

/** Played to its end without looping. */
export function hasEnded(m: MediaPlayback, serverNow: number): boolean {
  const d = m.item?.durationMs ?? 0;
  return Boolean(m.item) && m.playing && !m.loop && d > 0 && m.anchorAt !== null && serverNow - m.anchorAt >= d;
}

/** Heard right now: loaded, playing and not run out. */
export const isSounding = (m: MediaPlayback | null, serverNow: number): boolean => Boolean(m?.item) && Boolean(m?.playing) && !hasEnded(m as MediaPlayback, serverNow);

/** Seconds as m:ss (or h:mm:ss). */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

/** Drift beyond this (seconds) makes a player jump to the server's position. */
export const MAX_DRIFT_S = 0.3;

/** What a media element should do now to match the server: play or pause, and where to jump (null: stay). */
export function syncStep(m: MediaPlayback, serverNow: number, current: number): { play: boolean; seekTo: number | null } {
  const target = positionAt(m, serverNow) / 1000;
  const run = m.playing && !hasEnded(m, serverNow);
  const drift = Math.abs(current - target);
  // A paused player is only moved when it sits somewhere else; a running one only when it drifted.
  return { play: run, seekTo: drift > (run ? MAX_DRIFT_S : 0.05) ? target : null };
}

const CORNER = { x: 62, y: 5, w: 34, h: 34 };

/** The clip as a scene layer, on top of everything (corner or full canvas); null when nothing is on. */
export function mediaLayer(m: MediaPlayback | null, offset: number): Layer | null {
  if (!m?.item) return null;
  const at = m.display === 'corner' && m.item.kind === 'video' ? CORNER : { x: 0, y: 0, w: 100, h: 100 };
  return {
    id: `show-media-${m.item.id}`, type: 'video', name: m.item.name, ...at, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1,
    radius: m.display === 'corner' ? 16 : 0, visible: true, locked: true,
    props: {
      playback: true, src: m.item.src, kind: m.item.kind, sound: m.item.kind === 'audio', fit: 'contain', playing: m.playing, anchorAt: m.anchorAt ?? 0,
      positionMs: m.positionMs, durationMs: m.item.durationMs, loop: m.loop, volume: m.volume, offset, duck: m.duck,
    },
  };
}

/** The playback layer's props back as a state, for the player that draws it. */
export function mediaFromLayer(l: Layer): MediaPlayback {
  const p = l.props;
  const kind: MediaKind = p.kind === 'audio' ? 'audio' : 'video';
  const playing = p.playing === true;
  return {
    item: { id: l.id, name: l.name, kind, src: String(p.src), durationMs: num(p.durationMs, 0), ref: '' }, playing, anchorAt: playing ? num(p.anchorAt, 0) : null,
    positionMs: num(p.positionMs, 0), loop: p.loop === true, volume: num(p.volume, 1), display: 'full', by: '', duck: p.duck === true,
  };
}

/** Without a setup scene, the clip still airs: everyone on stage under it, like the automatic layout. */
const AUTO: Scene = {
  id: 'auto-media', name: 'Auto', transition: { type: 'cut', ms: 0, src: '', cutAt: 0 },
  layers: [{ id: 'auto-media-grid', type: 'grid', name: 'Everyone on stage', x: 1.25, y: 2.22, w: 97.5, h: 95.56, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: true, props: { nameTags: true, layout: 'auto', fit: 'fill', edge: false, avoid: true } }],
};

/** The scene with the clip on top. Clean feed does not hide it: a clip is the show's content, not a graphic. */
export function applyMedia(scene: Scene | null, m: MediaPlayback | null, offset: number): Scene | null {
  const layer = mediaLayer(m, offset);
  if (!layer) return scene;
  const base = scene ?? AUTO;
  return { ...base, layers: [...base.layers, layer] };
}

/** May this role run playback? Host and producers; guests never (backend canControlPlayback). */
export const canControlPlayback = (role: string | null | undefined): boolean => role === 'host' || role === 'producer';

/** Which room tracks the stream renderer (and so the program recording) subscribes to: people on stage, never a producer, never the clip's room track. */
export function rendererWantsTrack(onStage: boolean, trackName: string | undefined): boolean {
  return onStage && !isMediaTrackName(trackName);
}

/** The soundboard track reaches the stream only from the host or a producer (both run the board; guests have none). */
export function rendererWantsBoard(trackName: string | undefined, isHost: boolean, role: string | null): boolean {
  return (trackName === BOARD_TRACK_NAME || trackName === TTS_TRACK_NAME) && (isHost || role === 'producer');
}
