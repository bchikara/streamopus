import mongoose from 'mongoose';
import { Project, Recording } from '../models/Project';
import { Track } from '../models/Track';
import { Transcript } from '../models/Transcript';
import User from '../models/User';
import { canInProject } from './workspaceAccess';
import type { WorkspaceAction } from '../utils/workspaceRoles';
import { NOT_TRASHED } from '../utils/trashRules';

/**
 * What the video editor plays for a take: each person's picture, shared
 * screen and best sound, and the mixed program file when there is one.
 * Every per-person file starts at the take's origin, so there are no offsets.
 */

type Id = mongoose.Types.ObjectId;

/** `fps`: the file's frame rate when it was measured (added files); recordings made in Cue have none and are 30. */
export interface MediaRef { trackId: string; url: string; format: string; duration: number; width?: number; height?: number; hasAudio?: boolean; fps?: number }
/**
 * `host`: the show's owner (a lower third's role starts as "Host"). `angles`: their other cameras after
 * `video` (multicam, utils/angles.ts), in the order they were made; absent with one camera.
 */
export interface SourcePerson { id: string; name: string; host?: boolean; video?: MediaRef; screen?: MediaRef; audio?: MediaRef; angles?: MediaRef[] }
export interface EditSource {
  recordingId: string;
  /** What /dashboard/library/<key> uses for this take's session (libraryController). */
  sessionKey: string;
  title: string;
  /** The show's name, for an opening title. */
  show?: string;
  /** The show's id (its intro and outro, controllers/bookendController.ts). */
  showId?: string;
  /** Seconds, the longest track. Recording.duration (also kept to the millisecond) is the fallback before any track is ready. */
  duration: number;
  audioOnly: boolean;
  hasTranscript: boolean;
  people: SourcePerson[];
  program?: MediaRef;
  /** A picture (services/stillRecording.ts): its file and size; no people. Its clips are image clips (utils/keyframes.ts). */
  still?: MediaRef & { width: number; height: number };
}

export interface OwnedRecording {
  _id: Id; projectId: Id; sessionId?: Id; name: string; duration?: number; audioOnly?: boolean; transcriptId?: Id;
  /** Added files only: false until the editor can play it (services/media/prepare.ts). */
  prep?: { state?: string; editable?: boolean };
  /** A picture added for the editor (services/stillRecording.ts). */
  still?: { width: number; height: number };
  participants?: Array<{ participantId?: Id; participantName?: string }>;
}
interface TrackLean {
  _id: Id; participantId?: Id; type: string; sourceType?: string; format?: string; duration?: number; width?: number; height?: number;
  hasAudio?: boolean; proxy?: { status?: string }; fps?: number; sourceId?: string;
}

/** The take when the caller may do `action` in its show's workspace (services/workspaceAccess.ts), otherwise null. Ids must be plain strings. */
export async function ownedRecording(recordingId: unknown, userId: string, action: WorkspaceAction = 'edit'): Promise<OwnedRecording | null> {
  if (typeof recordingId !== 'string' || !mongoose.Types.ObjectId.isValid(recordingId) || !mongoose.Types.ObjectId.isValid(userId)) return null;
  // A take in the Trash cannot be opened, edited or used as a source (utils/trashRules.ts).
  const recording = await Recording.findOne({ _id: recordingId, ...NOT_TRASHED })
    .select('projectId sessionId name duration audioOnly transcriptId participants prep.state prep.editable still').lean<OwnedRecording>();
  if (!recording || !(await canInProject(userId, recording.projectId, action))) return null;
  return recording;
}

async function playableTracks(recordingId: Id): Promise<TrackLean[]> {
  return Track.find({ recordingId, status: 'ready', isTranslatedTrack: { $ne: true } })
    .select('participantId type sourceType sourceId format duration width height hasAudio proxy.status fps').sort({ createdAt: 1 }).lean<TrackLean[]>();
}

const longest = (tracks: TrackLean[]): number => tracks.reduce((max, t) => Math.max(max, Number.isFinite(t.duration) ? Number(t.duration) : 0), 0);

/** The take's length in seconds: its longest track, or the rounded Recording.duration when no track is ready. */
export async function sourceDuration(recording: OwnedRecording): Promise<number> {
  return longest(await playableTracks(recording._id)) || recording.duration || 0;
}

function ref(t: TrackLean): MediaRef {
  return {
    // The browser copy when there is one (an added file that would not play, or plays heavily); export reads the original.
    trackId: String(t._id), url: `/api/stream/track/${t._id}${t.proxy?.status === 'ready' ? '?v=preview' : ''}`,
    format: t.proxy?.status === 'ready' ? (t.type === 'audio' ? 'audio/mp4' : 'video/mp4') : t.format ?? '', duration: t.duration ?? 0,
    ...(t.width ? { width: t.width } : {}), ...(t.height ? { height: t.height } : {}), ...(t.fps && t.fps > 0 ? { fps: t.fps } : {}),
  };
}

/**
 * Lower is better: the compressed mic track, then the WAV (large to stream),
 * then the MP3 that was extracted from the video.
 */
function soundRank(t: TrackLean): number {
  const format = (t.format ?? '').toLowerCase();
  const kind = /mpeg|mp3/.test(format) ? 2 : /wav/.test(format) ? 1 : 0;
  return kind + (t.sourceType === 'mic' ? 0 : 10);
}

function personFrom(id: string, name: string, own: TrackLean[]): SourcePerson {
  const videos = own.filter((t) => t.type === 'video');
  // A studio phone camera (take stream `phone`, queues/takeAssemblyQueue.ts) is always another angle, never the main camera.
  const phone = (t: TrackLean) => /-phone$/.test(t.sourceId ?? '');
  const camera = videos.find((t) => t.sourceType === 'camera' && !phone(t)) ?? videos.find((t) => t.sourceType !== 'screen' && !phone(t)) ?? videos.find((t) => t.sourceType !== 'screen');
  const screen = videos.find((t) => t.sourceType === 'screen');
  // Every other camera or capture card is another angle (a multitrack import with two cameras for one person, a studio take with two video sources).
  const angles = videos.filter((t) => t !== camera && (t.sourceType === undefined || t.sourceType === 'camera' || t.sourceType === 'hdmi'));
  const sound = own.filter((t) => t.type === 'audio').sort((a, b) => soundRank(a) - soundRank(b))[0];
  const person: SourcePerson = { id, name };
  // hasAudio: the picture file carries sound. The editor plays it only with no separate sound file
  // (every reader prefers `audio`); Sync by sound measures any camera that has it, angles included.
  const voiced = (t: TrackLean) => t.hasAudio === true ? { hasAudio: true } : {};
  if (camera) person.video = { ...ref(camera), ...(!sound && camera.hasAudio !== false ? { hasAudio: true } : voiced(camera)) };
  if (screen) person.screen = ref(screen);
  if (sound) person.audio = ref(sound);
  if (camera && angles.length) person.angles = angles.map((t) => ({ ...ref(t), ...voiced(t) }));
  return person;
}

async function namesFor(ids: string[], recording: OwnedRecording): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const p of recording.participants ?? []) if (p.participantId && p.participantName) names.set(String(p.participantId), p.participantName);
  const users = await User.find({ _id: { $in: ids.filter((x) => mongoose.Types.ObjectId.isValid(x)) } }).select('name').lean<{ _id: Id; name?: string }[]>();
  for (const u of users) if (u.name) names.set(String(u._id), u.name);
  return names;
}

/** A picture as the editor plays it: no people, one image file, on a slot of its own. */
async function stillSource(recording: OwnedRecording & { still: { width: number; height: number } }, tracks: TrackLean[]): Promise<EditSource> {
  const image = tracks.find((t) => t.type === 'video');
  const show = await Project.findById(recording.projectId).select('name').lean<{ name?: string }>();
  return {
    recordingId: String(recording._id), sessionKey: `rec-${recording._id}`, title: recording.name, ...(show?.name ? { show: show.name } : {}),
    duration: longest(tracks) || recording.duration || 1, audioOnly: false, hasTranscript: false, people: [],
    ...(image ? { still: { trackId: String(image._id), url: `/api/stream/track/${image._id}`, format: image.format ?? 'image/jpeg', duration: 0, width: recording.still.width, height: recording.still.height } } : {}),
  };
}

export async function buildEditSource(recording: OwnedRecording): Promise<EditSource> {
  const tracks = await playableTracks(recording._id);
  if (recording.still) return stillSource({ ...recording, still: recording.still }, tracks);
  const program = tracks.find((t) => t.sourceType === 'program');
  // Music played through Cue is its own track (utils/musicFilter.ts), never a person's voice.
  const personal = tracks.filter((t) => t.sourceType !== 'program' && t.sourceType !== 'music' && t.participantId);
  const ids = Array.from(new Set(personal.map((t) => String(t.participantId))));
  const [names, transcript, show] = await Promise.all([
    namesFor(ids, recording),
    recording.transcriptId ? Promise.resolve(true) : Transcript.exists({ recordingId: recording._id }),
    Project.findById(recording.projectId).select('name userId').lean<{ name?: string; userId?: Id }>(),
  ]);
  const owner = show?.userId ? String(show.userId) : '';
  return {
    recordingId: String(recording._id),
    sessionKey: recording.sessionId ? String(recording.sessionId) : `rec-${recording._id}`,
    title: recording.name,
    ...(show?.name ? { show: show.name } : {}),
    showId: String(recording.projectId),
    duration: longest(tracks) || recording.duration || 0,
    audioOnly: Boolean(recording.audioOnly) || (tracks.length > 0 && !tracks.some((t) => t.type === 'video')),
    hasTranscript: Boolean(transcript),
    people: ids.map((id) => ({ ...personFrom(id, names.get(id) ?? 'Guest', personal.filter((t) => String(t.participantId) === id)), ...(id === owner ? { host: true } : {}) })),
    ...(program ? { program: ref(program) } : {}),
  };
}
