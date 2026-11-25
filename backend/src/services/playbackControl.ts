import crypto from 'crypto';
import mongoose from 'mongoose';
import Session from '../models/Session';
import Setup from '../models/Setup';
import Track from '../models/Track';
import { Recording } from '../models/Project';
import { KEY_PREFIX } from './setupAssets';
import { runShowAction, type ShowOutcome } from './showControl';
import { normalizeShow } from '../utils/showState';
import { assetFile, type LoadRequest, type MediaAction, type MediaOp, type PlaybackItem, type PlaybackRequest } from '../utils/mediaPlayback';

/**
 * Clips played into a live show (utils/mediaPlayback.ts): turns a request
 * into a stored item, writes it through the show state (so the studio, the
 * stream renderer and the program recording get it with the stage state),
 * lists what can be played, and finds the bytes for the session's file route.
 */

const newId = (): string => crypto.randomBytes(8).toString('hex');
export const playbackFilePath = (sessionId: string, itemId: string): string => `/api/sessions/${sessionId}/playback/file/${itemId}`;

interface TrackLean { _id: mongoose.Types.ObjectId; recordingId: mongoose.Types.ObjectId; type: string; duration?: number; s3Key?: string; format?: string; hasAudio?: boolean; proxy?: { status?: string; key?: string } }
const TRACK_FIELDS = 'recordingId type duration s3Key format hasAudio proxy.status proxy.key';

/** The best file of an added recording to play: its picture (with its own sound) when it has one, else its sound. */
function pickTrack(tracks: TrackLean[]): TrackLean | null {
  return tracks.find((t) => t.type === 'video') ?? tracks.find((t) => t.type === 'audio') ?? null;
}

async function readyTracks(recordingIds: mongoose.Types.ObjectId[]): Promise<TrackLean[]> {
  return Track.find({ recordingId: { $in: recordingIds }, status: 'ready', isTranslatedTrack: { $ne: true } }).select(TRACK_FIELDS).lean<TrackLean[]>();
}

/** A file added to the session's show (Library upload), as a playback item, or a refusal. */
async function showFileItem(sessionId: string, projectId: unknown, recordingId: string): Promise<PlaybackItem | string> {
  if (!projectId) return 'This session has no show to play files from.';
  const rec = await Recording.findOne({ _id: recordingId, projectId }).select('name prep').lean<{ _id: mongoose.Types.ObjectId; name: string; prep?: unknown }>();
  if (!rec || !rec.prep) return 'That file is not in this show any more.';
  const track = pickTrack(await readyTracks([rec._id]));
  if (!track) return 'That file is still being prepared. Try again in a moment.';
  const id = newId();
  return { id, name: rec.name, kind: track.type === 'video' ? 'video' : 'audio', src: playbackFilePath(sessionId, id), durationMs: Math.round((track.duration ?? 0) * 1000), ref: `track:${String(track._id)}` };
}

function assetItem(req: Extract<LoadRequest, { from: 'asset' }>): PlaybackItem | string {
  const asset = assetFile(req.src);
  if (!asset) return 'That file cannot be played into the show.';
  return { id: newId(), name: req.name, kind: asset.kind, src: req.src, durationMs: req.durationMs, ref: `asset:${asset.file}` };
}

export type PlaybackOutcome = ShowOutcome;

/** Runs one request from the host or a producer (`by`). */
export async function runPlayback(sessionId: string, projectId: unknown, request: PlaybackRequest, by: string): Promise<PlaybackOutcome> {
  let op: MediaOp;
  if (request.op === 'load') {
    const item = request.from === 'asset' ? assetItem(request) : await showFileItem(sessionId, projectId, request.recordingId);
    if (typeof item === 'string') return { ok: false, status: 400, message: item };
    op = { op: 'load', item, play: request.play };
  } else {
    op = request;
  }
  const action: MediaAction = { ...op, by };
  return runShowAction(sessionId, { type: 'media', action });
}

const AUDIO_MIME: Record<string, string> = { mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', aac: 'audio/aac' };
const VIDEO_MIME: Record<string, string> = { mp4: 'video/mp4', webm: 'video/webm' };

function trackMime(t: TrackLean, preview: boolean): string {
  if (preview) return t.type === 'audio' ? 'audio/mp4' : 'video/mp4';
  const f = (t.format ?? '').toLowerCase();
  if (f.includes('/')) return f;
  return (t.type === 'audio' ? AUDIO_MIME : VIDEO_MIME)[f] ?? (t.type === 'audio' ? 'audio/mp4' : 'video/mp4');
}

/**
 * The stored file behind the session's current clip, for its file route.
 * Only the clip that is loaded now is served (its id is random), so the route
 * never opens any other file of the show.
 */
export async function currentClipFile(sessionId: string, itemId: string): Promise<{ key: string; mime: string } | null> {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return null;
  const s = await Session.findById(sessionId).select('show').lean<{ show?: unknown }>();
  const item = s ? normalizeShow(s.show).media?.item : null;
  if (!item || item.id !== itemId) return null;
  if (item.ref.startsWith('asset:')) {
    const file = item.ref.slice('asset:'.length);
    const ext = file.split('.').pop() ?? '';
    return { key: `${KEY_PREFIX}${file}`, mime: AUDIO_MIME[ext] ?? VIDEO_MIME[ext] ?? 'application/octet-stream' };
  }
  const trackId = item.ref.startsWith('track:') ? item.ref.slice('track:'.length) : '';
  if (!mongoose.Types.ObjectId.isValid(trackId)) return null;
  const t = await Track.findById(trackId).select(TRACK_FIELDS).lean<TrackLean>();
  if (!t) return null;
  const preview = t.proxy?.status === 'ready' && Boolean(t.proxy.key);
  const key = preview ? t.proxy?.key : t.s3Key;
  return key ? { key, mime: trackMime(t, preview) } : null;
}

export interface LibraryFile { src: string; name: string; kind: 'video' | 'audio' }
export interface LibraryShowFile { recordingId: string; name: string; kind: 'video' | 'audio'; durationMs: number }

/** Video and sound files the host already uses in their scenes, once each. */
async function sceneFiles(hostId: string): Promise<LibraryFile[]> {
  const setups = await Setup.find({ userId: hostId }).select('scenes').lean<Array<{ scenes?: Array<{ layers?: Array<{ type?: string; name?: string; props?: Record<string, unknown> }> }> }>>();
  const out = new Map<string, LibraryFile>();
  for (const setup of setups) for (const scene of setup.scenes ?? []) for (const l of scene.layers ?? []) {
    const src = l.type === 'video' && typeof l.props?.src === 'string' ? l.props.src : '';
    const asset = src ? assetFile(src) : null;
    if (asset && !out.has(src)) out.set(src, { src, name: l.name || (asset.kind === 'video' ? 'Video' : 'Sound'), kind: asset.kind });
  }
  return [...out.values()].slice(0, 100);
}

/** Files added to the session's show that are ready to play. */
async function showFiles(projectId: unknown): Promise<LibraryShowFile[]> {
  if (!projectId) return [];
  const recs = await Recording.find({ projectId, prep: { $exists: true } }).select('name').sort({ createdAt: -1 }).limit(100).lean<Array<{ _id: mongoose.Types.ObjectId; name: string }>>();
  if (!recs.length) return [];
  const tracks = await readyTracks(recs.map((r) => r._id));
  return recs.flatMap((r) => {
    const t = pickTrack(tracks.filter((x) => String(x.recordingId) === String(r._id)));
    return t ? [{ recordingId: String(r._id), name: r.name, kind: t.type === 'video' ? 'video' as const : 'audio' as const, durationMs: Math.round((t.duration ?? 0) * 1000) }] : [];
  });
}

export async function playbackLibrary(hostId: string, projectId: unknown): Promise<{ scene: LibraryFile[]; show: LibraryShowFile[] }> {
  const [scene, show] = await Promise.all([sceneFiles(hostId), showFiles(projectId)]);
  return { scene, show };
}
