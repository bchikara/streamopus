import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Project, Recording, type IRecordingPrep } from '../models/Project';
import Session from '../models/Session';
import { Track } from '../models/Track';
import { Clip, type IClipDirection } from '../models/Clip';
import { formatState, renderUpToDate, type ClipFormatFields } from '../services/clipFormatService';
import User from '../models/User';
import { logger } from '../utils/logger';
import type { BackupUse } from '../types/backupCopy';
import { canInProject, workspaceScope } from '../services/workspaceAccess';
import type { ImportTags } from '../services/media/importTags';
import { posterPaths } from '../services/posterUrl';
import { boardOnlyItem, boardOnlyListItems } from '../services/libraryBoards';
import { NOT_TRASHED } from '../utils/trashRules';
import { takeSafety, takeUploadStates } from '../services/takeUploadState';

/**
 * The library: everything you have recorded, one item per session (the takes
 * recorded in it grouped together), with what a creator checks first: when,
 * which show, who was there, whether every track is safe, and clips waiting.
 * A recording without a session (an upload) is its own item. A session with
 * only a whiteboard and no takes is listed too (services/libraryBoards.ts).
 * REST by design (docs/APP_STRUCTURE_RESEARCH.md; the owner wants no GraphQL).
 */

type Id = mongoose.Types.ObjectId;
interface RecLean { _id: Id; projectId: Id; sessionId?: Id; tempRecordingId?: string; takeParts?: Record<string, { status?: string; at?: Date }>; name: string; duration?: number; status?: string; thumbnail?: string; posterKey?: string; audioOnly?: boolean; transcriptStatus?: string; createdAt: Date; prep?: IRecordingPrep; participants?: Array<{ participantId?: Id; participantName?: string }>; multitrack?: { state?: string }; backupCopy?: { used?: BackupUse[] }; importTags?: ImportTags }
interface TrackLean { _id: Id; recordingId: Id; participantId?: Id; type: string; sourceType?: string; status: string; duration?: number; size?: number; format?: string; waveformData?: number[]; width?: number; height?: number; proxy?: { status?: string } }

/** An added file on its way to the editor (services/media/prepare.ts); absent on studio takes. */
function prepOf(r: RecLean): { state: string; editable: boolean; step?: string; multitrack?: string; progress?: number; error?: string; transcript?: string; transcriptNote?: string } | undefined {
  const p = r.prep;
  if (!p) return undefined;
  return {
    state: p.state, editable: Boolean(p.editable),
    // Files imported together: 'uploading' / 'syncing' steps, and the sync's own state (services/multitrack/).
    ...(r.multitrack ? { multitrack: r.multitrack.state, ...(p.step ? { step: p.step } : {}) } : {}),
    ...(p.progress !== undefined ? { progress: p.progress } : {}), ...(p.error ? { error: p.error } : {}),
    ...(p.transcript ? { transcript: p.transcript } : {}), ...(p.transcriptNote ? { transcriptNote: p.transcriptNote } : {}),
  };
}

/** People whose take used the server's backup copy (services/backupCopy/), for the line "Used the backup copy for Sam". */
function backupUsedOf(r: RecLean): Array<{ person: string; whole: boolean; stretches: Array<{ fromSec: number; toSec: number }> }> | undefined {
  const used = r.backupCopy?.used ?? [];
  return used.length ? used.map((u) => ({ person: u.name, whole: Boolean(u.whole), stretches: u.stretches ?? [] })) : undefined;
}

/** An added file's own tags (services/media/importTags.ts); the length the prepare job measured fills one the file did not say. */
const tagsOf = (r: RecLean): ImportTags | undefined => (r.importTags ? { ...r.importTags, duration: r.importTags.duration || (r.duration ?? 0) } : undefined);

const PEAKS = 160;

/** A take with sound and no picture: recorded in audio-only mode, or simply nobody's camera was on. */
function isAudioOnly(r: RecLean, own: TrackLean[]): boolean {
  return Boolean(r.audioOnly) || (own.length > 0 && !own.some((t) => t.type === 'video'));
}

/** The track's stored waveform, thinned to a fixed number of peaks (0..1) for the player. */
function peaksOf(t: TrackLean): number[] | undefined {
  const data = t.type === 'audio' ? t.waveformData : undefined;
  if (!data?.length) return undefined;
  const step = data.length / PEAKS;
  if (step <= 1) return data.map((v) => Math.round(v * 100) / 100);
  return Array.from({ length: PEAKS }, (_, i) => {
    const slice = data.slice(Math.floor(i * step), Math.max(Math.floor(i * step) + 1, Math.floor((i + 1) * step)));
    return Math.round(Math.max(...slice) * 100) / 100;
  });
}

const MAX_RECORDINGS = 300;

/** A made clip with a shape it needs missing, or cut before the last change to its start, end or crop (review sheet). */
const clipOutOfDate = (c: ClipFormatFields): boolean => !renderUpToDate(c);
/** The shapes a made clip can be downloaded in now. */
const clipFiles = (c: ClipFormatFields): string[] => formatState(c).filter((f) => f.made).map((f) => f.aspect);

/** Users by their names; people named when files were imported together (services/multitrack/) are not users. */
async function namesFor(ids: Id[], recs: RecLean[] = []): Promise<Map<string, string>> {
  const users = await User.find({ _id: { $in: ids } }).select('name').lean<{ _id: Id; name: string }[]>();
  const names = new Map<string, string>();
  for (const r of recs) for (const p of r.participants ?? []) if (p.participantId && p.participantName) names.set(String(p.participantId), p.participantName);
  for (const u of users) names.set(String(u._id), u.name);
  return names;
}

function itemKey(r: RecLean): string {
  return r.sessionId ? String(r.sessionId) : `rec-${r._id}`;
}

/** The shows of the workspace the app shows (services/workspaceAccess.ts). */
async function scopedShows(userId: string): Promise<{ _id: Id; name: string }[]> {
  const { filter } = await workspaceScope(userId);
  return Project.find(filter).select('name').lean<{ _id: Id; name: string }[]>();
}

/** The shows holding this item that the caller may see, in any of their workspaces. */
async function visibleShows(userId: string, recId: string | null, id: string): Promise<{ _id: Id; name: string }[]> {
  const ids = await Recording.find(recId ? { _id: recId, ...NOT_TRASHED } : { sessionId: id, ...NOT_TRASHED }).distinct('projectId') as Id[];
  const allowed: Id[] = [];
  for (const pid of ids) if (await canInProject(userId, pid, 'view')) allowed.push(pid);
  return Project.find({ _id: { $in: allowed } }).select('name').lean<{ _id: Id; name: string }[]>();
}

async function loadLibrary(userId: string, showId?: string) {
  const projects = await scopedShows(userId);
  // A show shared with the caller as a guest (services/access/guests.ts) opens by its id; it never joins the full list.
  if (showId && !projects.some((p) => String(p._id) === showId) && (await canInProject(userId, showId, 'view'))) {
    const shared = await Project.findById(showId).select('name').lean<{ _id: Id; name: string }>();
    if (shared) projects.push(shared);
  }
  const showName = new Map(projects.map((p) => [String(p._id), p.name]));
  const projectIds = showId ? projects.filter((p) => String(p._id) === showId).map((p) => p._id) : projects.map((p) => p._id);
  // Pictures added in the editor (Recording.still) are editor media, not takes.
  const recs = await Recording.find({ projectId: { $in: projectIds }, still: { $exists: false }, ...NOT_TRASHED })
    .select('projectId sessionId tempRecordingId takeParts name duration status thumbnail posterKey audioOnly transcriptStatus createdAt prep participants.participantId participants.participantName multitrack.state backupCopy.used')
    .sort({ createdAt: -1 }).limit(MAX_RECORDINGS).lean<RecLean[]>();
  const recIds = recs.map((r) => r._id);
  const [tracks, clips, sessions] = await Promise.all([
    Track.find({ recordingId: { $in: recIds } }).select('recordingId participantId type sourceType status duration size').lean<TrackLean[]>(),
    Clip.aggregate<{ _id: Id; n: number }>([{ $match: { recordingId: { $in: recIds }, status: 'suggested', kind: { $ne: 'audiogram' } } }, { $group: { _id: '$recordingId', n: { $sum: 1 } } }]),
    Session.find({ _id: { $in: recs.map((r) => r.sessionId).filter(Boolean) } }).select('name').lean<{ _id: Id; name: string }[]>(),
  ]);
  return { projects, showName, recs, tracks, clips, sessions };
}

export const listLibrary = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = String(req.user?.userId);
    const showId = typeof req.query.show === 'string' && mongoose.Types.ObjectId.isValid(req.query.show) ? req.query.show : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const { projects, showName, recs, tracks, clips, sessions } = await loadLibrary(userId, showId);
    const sessionName = new Map(sessions.map((s) => [String(s._id), s.name]));
    const names = await namesFor(Array.from(new Set(tracks.map((t) => String(t.participantId)).filter((x) => mongoose.Types.ObjectId.isValid(x)))).map((x) => new mongoose.Types.ObjectId(x)), recs);
    const clipsBy = new Map(clips.map((c) => [String(c._id), c.n]));
    const tracksBy = new Map<string, TrackLean[]>();
    for (const t of tracks) { const k = String(t.recordingId); const list = tracksBy.get(k); if (list) list.push(t); else tracksBy.set(k, [t]); }
    const posters = await posterPaths(recs);
    const uploads = await takeUploadStates(recs);

    const items = new Map<string, {
      key: string; sessionId: string | null; name: string; showId: string; showName: string; at: string; durationSec: number;
      takes: Array<{ id: string; name: string; duration: number; status: string; thumbnail: boolean; poster: string | null; audioOnly: boolean; transcript?: string; createdAt: string; prep?: ReturnType<typeof prepOf>; backupUsed?: ReturnType<typeof backupUsedOf>; upload?: ReturnType<typeof uploads.get>; safety?: ReturnType<typeof takeSafety> }>;
      people: string[]; tracks: number; tracksReady: number; tracksFailed: number; clipsWaiting: number;
    }>();
    for (const r of recs) {
      const key = itemKey(r);
      const own = tracksBy.get(String(r._id)) ?? [];
      let item = items.get(key);
      if (!item) {
        item = {
          key, sessionId: r.sessionId ? String(r.sessionId) : null,
          name: (r.sessionId && sessionName.get(String(r.sessionId))) || r.name,
          showId: String(r.projectId), showName: showName.get(String(r.projectId)) ?? 'Show',
          at: r.createdAt.toISOString(), durationSec: 0, takes: [], people: [], tracks: 0, tracksReady: 0, tracksFailed: 0, clipsWaiting: 0,
        };
        items.set(key, item);
      }
      item.takes.push({ id: String(r._id), name: r.name, duration: r.duration ?? 0, status: r.status ?? 'ready', thumbnail: Boolean(r.thumbnail), poster: posters.get(String(r._id)) ?? null, audioOnly: isAudioOnly(r, own), ...(r.transcriptStatus === 'completed' ? { transcript: 'ready' } : {}), createdAt: r.createdAt.toISOString(), prep: prepOf(r), backupUsed: backupUsedOf(r), upload: uploads.get(String(r._id)), safety: takeSafety(r) });
      item.durationSec += r.duration ?? 0;
      item.tracks += own.length;
      item.tracksReady += own.filter((t) => t.status === 'ready').length;
      item.tracksFailed += own.filter((t) => t.status === 'error' || t.status === 'failed').length;
      item.clipsWaiting += clipsBy.get(String(r._id)) ?? 0;
      own.forEach((t) => { const n = names.get(String(t.participantId)); if (n && !item!.people.includes(n)) item!.people.push(n); });
    }
    const boards = await boardOnlyListItems(projects.filter((p) => !showId || String(p._id) === showId).map((p) => p._id), new Set(items.keys()), showName);
    const all = boards.length ? [...items.values(), ...boards].sort((a, b) => b.at.localeCompare(a.at)) : Array.from(items.values());
    const list = all.filter((i) => !q || i.name.toLowerCase().includes(q) || i.showName.toLowerCase().includes(q) || i.people.some((p) => p.toLowerCase().includes(q)));
    const counts = new Map<string, number>();
    list.forEach((i) => counts.set(i.showId, (counts.get(i.showId) ?? 0) + 1));
    res.json({
      success: true,
      shows: projects.map((p) => ({ id: String(p._id), name: p.name, sessions: counts.get(String(p._id)) ?? 0 })),
      items: list,
    });
  } catch (error) {
    logger.error('Library list failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load your library' });
  }
};

/**
 * One session: its takes, every track with whose it is and whether it is safe,
 * and the clips found in it. The key is a session id, or rec-<recordingId>
 * for a recording that has no session.
 */
export const getLibraryItem = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = String(req.user?.userId);
    const key = req.params.key;
    const recId = key.startsWith('rec-') ? key.slice(4) : null;
    const id = recId ?? key;
    if (!mongoose.Types.ObjectId.isValid(id)) { res.status(400).json({ success: false, message: 'Invalid id' }); return; }

    // Any show the caller can see: the one asked for may be in another of their workspaces.
    const projects = await visibleShows(userId, recId, id);
    const owned = new Set(projects.map((p) => String(p._id)));
    const recs = (await Recording.find(recId ? { _id: recId, ...NOT_TRASHED } : { sessionId: id, ...NOT_TRASHED })
      .select('projectId sessionId tempRecordingId takeParts name duration status thumbnail posterKey audioOnly createdAt prep participants.participantId participants.participantName multitrack.state backupCopy.used importTags').sort({ createdAt: 1 }).lean<RecLean[]>())
      .filter((r) => owned.has(String(r.projectId)));
    if (recs.length === 0) {
      const board = recId ? null : await boardOnlyItem(userId, id);
      if (board) res.json({ success: true, item: { ...board, key } });
      else res.status(404).json({ success: false, message: 'Not found in your library' });
      return;
    }

    const recIds = recs.map((r) => r._id);
    const [tracks, clips, session] = await Promise.all([
      Track.find({ recordingId: { $in: recIds }, isTranslatedTrack: { $ne: true } }).select('recordingId participantId type sourceType status duration size format waveformData width height proxy.status').lean<TrackLean[]>(),
      Clip.find({ recordingId: { $in: recIds } }).select('recordingId title startSec endSec adjustedStartSec adjustedEndSec cropBias follow captionStyle kind audiogram rendered score status hostMarked reasons direction targets renders s3Key aspectRatio rendererVersion').sort({ score: -1 }).lean<Array<{ _id: Id; recordingId: Id; title?: string; startSec: number; endSec: number; adjustedStartSec?: number; adjustedEndSec?: number; cropBias?: number; follow?: boolean; captionStyle?: string; rendered?: { startSec: number; endSec: number; cropBias: number }; score?: number; status: string; hostMarked?: boolean; reasons?: string[]; direction?: IClipDirection } & Pick<ClipFormatFields, 'targets' | 'renders' | 's3Key' | 'aspectRatio' | 'rendererVersion' | 'kind' | 'audiogram'>>>(),
      recId ? null : Session.findById(id).select('name date startTime').lean<{ name: string; date: Date; startTime: string } | null>(),
    ]);
    const names = await namesFor(tracks.map((t) => t.participantId).filter((x): x is Id => Boolean(x)), recs);
    const show = projects.find((p) => String(p._id) === String(recs[0].projectId));
    const posters = await posterPaths(recs);
    const uploads = await takeUploadStates(recs);

    res.json({
      success: true,
      item: {
        key,
        name: session?.name ?? recs[0].name,
        showId: String(recs[0].projectId),
        showName: show?.name ?? 'Show',
        at: recs[0].createdAt.toISOString(),
        takes: recs.map((r) => {
          const own = tracks.filter((t) => String(t.recordingId) === String(r._id));
          return {
            id: String(r._id), name: r.name, duration: r.duration ?? 0, status: r.status ?? 'ready', thumbnail: Boolean(r.thumbnail), poster: posters.get(String(r._id)) ?? null, audioOnly: isAudioOnly(r, own), createdAt: r.createdAt.toISOString(), prep: prepOf(r), backupUsed: backupUsedOf(r), tags: tagsOf(r), upload: uploads.get(String(r._id)), safety: takeSafety(r),
            tracks: own.map((t) => ({
              id: String(t._id), type: t.type, source: t.sourceType ?? t.type, status: t.status,
              person: names.get(String(t.participantId)) ?? 'Guest', duration: t.duration ?? 0, size: t.size ?? 0,
              format: t.format ?? '', peaks: peaksOf(t), preview: t.proxy?.status === 'ready',
              ...(t.width && t.height ? { width: t.width, height: t.height } : {}),
            })),
          };
        }),
        clips: clips.map((c) => ({ id: String(c._id), takeId: String(c.recordingId), title: c.title ?? 'Untitled moment', startSec: c.adjustedStartSec ?? c.startSec, endSec: c.adjustedEndSec ?? c.endSec, score: c.score ?? null, status: c.status, marked: Boolean(c.hostMarked), ...(c.reasons?.length ? { reasons: c.reasons } : {}), ...(c.direction ? { direction: c.direction } : {}), outOfDate: clipOutOfDate(c), files: clipFiles(c), ...(c.kind === 'audiogram' ? { kind: 'audiogram' } : {}) })),
      },
    });
  } catch (error) {
    logger.error('Library item failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load this session' });
  }
};
