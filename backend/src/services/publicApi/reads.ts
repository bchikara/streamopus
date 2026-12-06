import mongoose from 'mongoose';
import { Project, Recording } from '../../models/Project';
import Session from '../../models/Session';
import { Track } from '../../models/Track';
import { Transcript } from '../../models/Transcript';
import { Clip } from '../../models/Clip';
import { SocialPost } from '../../models/SocialPost';
import { isPersonal, loadWorkspace } from '../workspaceAccess';
import { scopeFilter } from '../../utils/workspaceRoles';
import { afterCursor, decodeCursor, pageOf, readLimit, type Page } from '../../utils/apiPagination';
import { rankScores } from '../momentScore/rankScore';
import { getPresignedDownloadUrl } from '../r2Service';
import { platforms } from '../social/platformRegistry';
import { ApiError } from './errors';
import { clipsWhere, meetingTakesIn, NOT_MEETING_SESSION, postsWhere, takesWhere, type ContentScope } from './noMeetings';
import { IN_TRASH } from '../../utils/trashRules';
import {
  clipView, fileView, postView, recordingView, sessionView, showView, transcriptView,
  type ClipRow, type PostRow, type RecordingRow, type SessionRow, type ShowRow, type TrackRow, type TranscriptRow,
} from './views';

/**
 * The public API's reads. Every query is limited to the key's workspace
 * first (shows by the workspace scope rule, everything else through those
 * shows, posts by workspaceId), so an id from another workspace is simply
 * not found (404), the same as an id that does not exist. Team meetings are
 * left out of every read the same way (noMeetings.ts): their sessions,
 * recordings, files, transcripts, clips and the posts made from them are 404
 * by id and never listed.
 */

type Id = mongoose.Types.ObjectId;
type Query = Record<string, unknown>;
const oid = (s: string): Id => new mongoose.Types.ObjectId(s);
const LINK_SECONDS = 3600;

const notFound = (what: string): ApiError => new ApiError(404, 'not_found', `No ${what} with that id in this workspace.`);

function idParam(raw: unknown, what: string): Id {
  if (typeof raw !== 'string' || !mongoose.Types.ObjectId.isValid(raw) || raw.length !== 24) throw notFound(what);
  return oid(raw);
}

/** An optional filter id: absent -> undefined; malformed -> 400. */
function filterId(raw: unknown, name: string): Id | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (typeof raw !== 'string' || !/^[0-9a-f]{24}$/i.test(raw)) throw new ApiError(400, 'invalid_parameter', `${name} must be an id.`);
  return oid(raw);
}

interface PageQuery { limit?: unknown; starting_after?: unknown }

function paging(q: PageQuery): { limit: number; after: Query } {
  const limit = readLimit(q.limit);
  if (limit === 'bad') throw new ApiError(400, 'invalid_parameter', 'limit must be a whole number from 1 to 100.');
  const c = decodeCursor(q.starting_after);
  if (c === 'bad') throw new ApiError(400, 'invalid_cursor', 'starting_after must be a next_cursor this API returned.');
  return { limit, after: afterCursor(c, oid) };
}

/** Finds up to `n` rows matching `where`, newest first; one per model so each keeps its own types. */
type Finder<R> = (where: Query, n: number) => Promise<R[]>;

function finder<R>(model: { find: (f: Query) => { select: (s: string) => { sort: (o: Record<string, 1 | -1>) => { limit: (n: number) => { lean: <X>() => PromiseLike<X> } } } } }, select: string): Finder<R> {
  return async (where, n) => model.find(where).select(select).sort({ createdAt: -1, _id: -1 }).limit(n).lean<R[]>();
}

async function listOf<R extends { _id: unknown; createdAt: Date }, T>(find: Finder<R>, filter: Query, q: PageQuery, view: (r: R) => T): Promise<Page<T>> {
  const { limit, after } = paging(q);
  const where = Object.keys(after).length ? { $and: [filter, after] } : filter;
  return pageOf(await find(where, limit + 1), limit, view);
}

/** The workspace's shows filter (a personal workspace also holds its owner's shows from before workspaces). */
export async function showsFilter(wsId: Id): Promise<Query> {
  const ws = await loadWorkspace(wsId);
  if (!ws) throw notFound('workspace');
  return scopeFilter({ _id: ws._id, ownerId: ws.ownerId, personal: isPersonal(ws) });
}

async function showIds(wsId: Id, only?: Id): Promise<Id[]> {
  const f = await showsFilter(wsId);
  return (await Project.find(only ? { $and: [f, { _id: only }] } : f).distinct('_id')) as Id[];
}

/** The workspace's shows (or one of them) and the meeting takes in them, which no read returns. */
export async function contentScope(wsId: Id, only?: Id): Promise<ContentScope> {
  const shows = await showIds(wsId, only);
  // Takes in the Trash are left out the same way as meeting takes (utils/trashRules.ts).
  const trashed = shows.length ? await Recording.find({ projectId: { $in: shows }, ...IN_TRASH }).distinct('_id') as Id[] : [];
  return { shows, meetingTakes: [...await meetingTakesIn(shows), ...trashed] };
}

const SHOW_FIELDS = 'name description createdAt updatedAt';
const SESSION_FIELDS = 'projectId name status date startTime endTime timezone startedAt endedAt createdAt';
const RECORDING_FIELDS = 'projectId sessionId name status duration transcriptStatus audioOnly recordingStartedAt createdAt updatedAt';
const CLIP_FIELDS = 'userId recordingId projectId title kind startSec endSec adjustedStartSec adjustedEndSec status transcript score reasons hostMarked aspectRatio moment createdAt';
/** Takes only: editor stills are not recordings people made. */
const TAKES = { still: { $exists: false } };

export async function listShows(wsId: Id, q: PageQuery): Promise<Page<ReturnType<typeof showView>>> {
  return listOf(finder<ShowRow>(Project, SHOW_FIELDS), await showsFilter(wsId), q, showView);
}

export async function getShow(wsId: Id, id: unknown): Promise<ReturnType<typeof showView>> {
  const row = await Project.findOne({ $and: [await showsFilter(wsId), { _id: idParam(id, 'show') }] }).select(SHOW_FIELDS).lean<ShowRow>();
  if (!row) throw notFound('show');
  return showView(row);
}

export async function listSessions(wsId: Id, q: PageQuery & { show_id?: unknown }): Promise<Page<ReturnType<typeof sessionView>>> {
  const ids = await showIds(wsId, filterId(q.show_id, 'show_id'));
  return listOf(finder<SessionRow>(Session, SESSION_FIELDS), { projectId: { $in: ids }, ...NOT_MEETING_SESSION }, q, sessionView);
}

export async function getSession(wsId: Id, id: unknown): Promise<ReturnType<typeof sessionView>> {
  const row = await Session.findOne({ _id: idParam(id, 'session'), projectId: { $in: await showIds(wsId) }, ...NOT_MEETING_SESSION }).select(SESSION_FIELDS).lean<SessionRow>();
  if (!row) throw notFound('session');
  return sessionView(row);
}

export async function listRecordings(wsId: Id, q: PageQuery & { show_id?: unknown; session_id?: unknown }): Promise<Page<ReturnType<typeof recordingView>>> {
  const scope = await contentScope(wsId, filterId(q.show_id, 'show_id'));
  const session = filterId(q.session_id, 'session_id');
  return listOf(finder<RecordingRow>(Recording, RECORDING_FIELDS), { ...takesWhere(scope), ...TAKES, ...(session ? { sessionId: session } : {}) }, q, recordingView);
}

async function recordingIn(wsId: Id, id: unknown): Promise<RecordingRow> {
  const want = idParam(id, 'recording');
  const row = await Recording.findOne({ $and: [{ _id: want }, takesWhere(await contentScope(wsId))], ...TAKES }).select(RECORDING_FIELDS).lean<RecordingRow>();
  if (!row) throw notFound('recording');
  return row;
}

export async function getRecording(wsId: Id, id: unknown): Promise<ReturnType<typeof recordingView>> {
  return recordingView(await recordingIn(wsId, id));
}

/** The take's ready files, each with a download link that works for one hour. */
export async function recordingFiles(wsId: Id, id: unknown): Promise<{ object: 'list'; data: Array<ReturnType<typeof fileView>>; has_more: false; next_cursor: null }> {
  const rec = await recordingIn(wsId, id);
  const tracks = await Track.find({ recordingId: rec._id, status: 'ready', s3Key: { $type: 'string', $ne: '' } })
    .select('sourceType sourceName type format size duration width height s3Key').sort({ createdAt: 1 }).limit(50).lean<Array<TrackRow & { s3Key: string }>>();
  const expires = new Date(Date.now() + LINK_SECONDS * 1000);
  const data = await Promise.all(tracks.map(async (t) => fileView(t, await getPresignedDownloadUrl(t.s3Key, LINK_SECONDS), expires)));
  return { object: 'list', data, has_more: false, next_cursor: null };
}

export async function getTranscript(wsId: Id, id: unknown): Promise<ReturnType<typeof transcriptView>> {
  const rec = await recordingIn(wsId, id);
  const t = await Transcript.findOne({ recordingId: rec._id }).select('recordingId language fullText duration words speakers translations.language generatedAt').lean<TranscriptRow>();
  if (!t) throw new ApiError(404, 'transcript_not_ready', 'This recording has no transcript yet. Listen for transcript.ready.');
  return transcriptView(t);
}

/** Clips ranked the way the app ranks them (the AI moment score when it still matches the clip, else the detector's). */
async function withScores(rows: ClipRow[]): Promise<Array<ClipRow & { scoreBy: 'ai' | 'detector' }>> {
  const byTake = new Map<string, ClipRow[]>();
  for (const r of rows) byTake.set(String(r.recordingId), [...(byTake.get(String(r.recordingId)) ?? []), r]);
  const scored = new Map<string, ClipRow & { scoreBy: 'ai' | 'detector' }>();
  for (const [rid, group] of byTake) for (const c of await rankScores(group, rid)) scored.set(String(c._id), c);
  return rows.map((r) => scored.get(String(r._id)) ?? { ...r, scoreBy: 'detector' as const });
}

export async function listClips(wsId: Id, q: PageQuery & { recording_id?: unknown }): Promise<Page<ReturnType<typeof clipView>>> {
  const rid = filterId(q.recording_id, 'recording_id');
  const where = clipsWhere(await contentScope(wsId));
  const filter: Query = rid ? { $and: [where, { recordingId: rid }] } : where;
  const page = await listOf(finder<ClipRow>(Clip, CLIP_FIELDS), filter, q, (r: ClipRow) => r);
  return { ...page, data: (await withScores(page.data)).map(clipView) };
}

export async function getClip(wsId: Id, id: unknown): Promise<ReturnType<typeof clipView>> {
  const want = idParam(id, 'clip');
  const row = await Clip.findOne({ $and: [{ _id: want }, clipsWhere(await contentScope(wsId))] }).select(CLIP_FIELDS).lean<ClipRow>();
  if (!row) throw notFound('clip');
  return clipView((await withScores([row]))[0]);
}

const POST_STATUSES = ['scheduled', 'waiting', 'uploading', 'processing', 'published', 'inbox', 'failed', 'cancelled'];

function titleOf(p: PostRow): string {
  try { return platforms.get(p.platform)?.summary(p as never).title || p.source.name || ''; } catch { return p.source.name ?? ''; }
}

export const postOut = (p: PostRow): ReturnType<typeof postView> => postView(p, titleOf(p));

export async function listPosts(wsId: Id, q: PageQuery & { status?: unknown; clip_id?: unknown }): Promise<Page<ReturnType<typeof postView>>> {
  if (q.status !== undefined && (typeof q.status !== 'string' || !POST_STATUSES.includes(q.status))) {
    throw new ApiError(400, 'invalid_parameter', `status must be one of ${POST_STATUSES.join(', ')}.`);
  }
  const clip = filterId(q.clip_id, 'clip_id');
  const filter: Query = {
    $and: [{ workspaceId: wsId, ...(q.status ? { status: q.status } : {}) }, await postsWhere(await contentScope(wsId)), ...(clip ? [{ 'source.kind': 'clip', 'source.id': clip }] : [])],
  };
  return listOf(finder<PostRow>(SocialPost, '-sessionSealed'), filter, q, postOut);
}

export async function getPost(wsId: Id, id: unknown): Promise<ReturnType<typeof postView>> {
  const want = idParam(id, 'post');
  const row = await SocialPost.findOne({ $and: [{ _id: want, workspaceId: wsId }, await postsWhere(await contentScope(wsId))] }).select('-sessionSealed').lean<PostRow>();
  if (!row) throw notFound('post');
  return postOut(row);
}
