import mongoose from 'mongoose';
import { Export, Recording } from '../../models/Project';
import Session, { type ISession } from '../../models/Session';
import Webinar, { type IWebinar } from '../../models/Webinar';
import Interaction from '../../models/Interaction';
import { Track } from '../../models/Track';
import { canInProject, exportFor } from '../workspaceAccess';
import { downloadAllowed } from '../approvals/gates';
import { trashedAny } from '../trash/links';
import { replayFile } from '../webinarWatch';
import { membersOnlyOf } from '../money/memberAccess';
import { objectSize } from '../r2Service';
import { cleanTitle, type PrivateReason } from '../../utils/lmsRules';
import type { FileCue } from '../../utils/subtitleFile';
import type { Poll } from '../../utils/polls';
import type { WorkspaceAction } from '../../utils/workspaceRoles';

/**
 * What a package is made from (adv-scorm-lms): a finished video export of an
 * edit, or a webinar's replay. Read fresh at every use (options, create,
 * build, each stream), so a video deleted, trashed, taken down or made
 * private since stops there. Storage keys stay on the server.
 */

type Id = mongoose.Types.ObjectId;

export interface LmsSource {
  kind: 'export' | 'webinar';
  ownerId: string;
  projectId: string;
  exportId: string | null;
  webinarId: string | null;
  /** The webinar's session (null for an edit's export). */
  sessionId: string | null;
  recordingId: string | null;
  editId: string | null;
  title: string;
  video: { key: string; name: string; sizeBytes: number; durationSec: number };
  chapters: Array<{ start: number; title: string }>;
  captions: { key: string } | { cues: FileCue[] } | null;
  quiz: Array<{ question: string; multi: boolean; options: Array<{ id: string; label: string }>; correct: string[] }>;
  privacy: PrivateReason[];
}

export type SourceResult = { ok: true; source: LmsSource } | { ok: false; status: number; message: string };

interface ExportLean {
  _id: Id; projectId: Id; userId?: Id; recordingId?: Id; editId?: Id; name: string; kind?: string; format?: string; codec?: string; status: string;
  durationSec?: number; sizeBytes?: number; chapters?: Array<{ start: number; title: string }>;
  files?: Array<{ key: string; name: string; sizeBytes?: number; contentType?: string }>;
  subtitles?: { sidecar: boolean }; subtitleCues?: FileCue[];
}

const READY = ['ready', 'completed'];
const isVtt = (f: { name: string; contentType?: string }) => f.contentType === 'text/vtt' || f.name.toLowerCase().endsWith('.vtt');

/** Privacy facts of the take a video came from (team meeting, rehearsal). */
async function takeFacts(recordingId: unknown): Promise<PrivateReason[]> {
  if (!recordingId || !mongoose.Types.ObjectId.isValid(String(recordingId))) return [];
  const take = await Recording.findById(String(recordingId)).select('sessionId').lean<{ sessionId?: Id }>();
  const s = take?.sessionId ? await Session.findById(take.sessionId).select('kind rehearsalTakeIds').lean<{ kind?: string; rehearsalTakeIds?: string[] }>() : null;
  const out: PrivateReason[] = [];
  if (s?.kind === 'meeting') out.push('meeting');
  if (s?.rehearsalTakeIds?.includes(String(recordingId))) out.push('rehearsal');
  return out;
}

/** An edit's video export the caller may use: H.264 MP4, ready, not trashed. */
export async function exportSource(exportId: unknown, userId: string, action: WorkspaceAction): Promise<SourceResult> {
  const row = await exportFor<ExportLean>(exportId, userId, action, false);
  if (!row) return { ok: false, status: 404, message: 'Not found' };
  const withCues = await Export.findById(row._id).select('+subtitleCues').lean<ExportLean>();
  const ex = { ...row, subtitleCues: withCues?.subtitleCues };
  if (!READY.includes(ex.status)) return { ok: false, status: 409, message: 'This export is not ready yet.' };
  const file = ex.files?.[0];
  const isVideo = (ex.kind ?? 'video') === 'video' && (ex.format ?? 'mp4') === 'mp4' && (ex.codec ?? 'h264') === 'h264';
  if (!file || !isVideo) return { ok: false, status: 422, message: 'LMS packages need a video exported as H.264 MP4, which every browser plays.' };
  if (await trashedAny(ex.recordingId, ex.editId)) return { ok: false, status: 404, message: 'Not found' };
  const privacy = await takeFacts(ex.recordingId);
  if (!(await downloadAllowed(userId, ex)).ok) privacy.push('review');
  const vtt = ex.files?.find(isVtt);
  return {
    ok: true,
    source: {
      kind: 'export', ownerId: String(ex.userId ?? userId), projectId: String(ex.projectId), exportId: String(ex._id), webinarId: null, sessionId: null,
      recordingId: ex.recordingId ? String(ex.recordingId) : null, editId: ex.editId ? String(ex.editId) : null, title: cleanTitle(ex.name),
      video: { key: file.key, name: file.name, sizeBytes: file.sizeBytes ?? ex.sizeBytes ?? 0, durationSec: ex.durationSec ?? 0 },
      chapters: ex.chapters ?? [], captions: vtt ? { key: vtt.key } : ex.subtitleCues?.length ? { cues: ex.subtitleCues } : null, quiz: [], privacy,
    },
  };
}

/** The webinar's quiz polls that have a right answer (word clouds have none). */
async function quizOf(sessionId: Id): Promise<LmsSource['quiz']> {
  const row = await Interaction.findOne({ sessionId }).select('state').lean<{ state?: { polls?: Poll[] } }>();
  return (row?.state?.polls ?? [])
    .filter((p) => p.quiz && p.kind !== 'words' && p.correct.length > 0)
    .map((p) => ({ question: p.question, multi: p.kind === 'multi', options: p.options, correct: p.correct }));
}

function webinarFacts(w: IWebinar, session: ISession): PrivateReason[] {
  const out: PrivateReason[] = [];
  if (session.kind === 'meeting') out.push('meeting');
  if (w.tickets?.enabled || w.tickets?.replaySales) out.push('paid');
  if (membersOnlyOf(w).only) out.push('members');
  if (w.recordingPolicy?.watermark) out.push('watermark');
  return out;
}

/**
 * The show a replay file is filed under: its export's, or the take's that holds the program
 * recording. Set by the server; Session.projectId is the host's to change, so it never decides this.
 */
async function replayShow(fromExport: ExportLean | null, key: string): Promise<Id | null> {
  if (fromExport) return fromExport.projectId ?? null;
  const track = await Track.findOne({ s3Key: key, sourceType: 'program' }).select('recordingId').lean<{ recordingId?: Id }>();
  const take = track?.recordingId ? await Recording.findById(track.recordingId).select('projectId').lean<{ projectId?: Id }>() : null;
  return take?.projectId ?? null;
}

/** The replay of the caller's own webinar (session id), and what is known about it. */
export async function webinarSource(sessionId: unknown, userId: string): Promise<SourceResult> {
  if (!mongoose.Types.ObjectId.isValid(String(sessionId)) || !mongoose.Types.ObjectId.isValid(userId)) return { ok: false, status: 404, message: 'Not found' };
  const session = await Session.findOne({ _id: String(sessionId), userId });
  const w = session ? await Webinar.findOne({ sessionId: session._id }) : null;
  if (!session || !w || w.takedown?.at) return { ok: false, status: 404, message: 'Not found' };
  const file = await replayFile(w, session);
  if (!file) return { ok: false, status: 409, message: 'The replay is not ready yet.' };
  const ex = w.replay.exportId ? await Export.findOne({ _id: w.replay.exportId, userId: w.userId, status: { $in: READY } }).select('+subtitleCues').lean<ExportLean>() : null;
  const fromExport = ex?.files?.[0]?.key === file.key ? ex : null;
  if (!/\.mp4$/i.test(file.name) && !fromExport) return { ok: false, status: 422, message: 'LMS packages need an MP4 replay.' };
  // The host must still be able to edit the show the recording is filed under (leaving a workspace ends it).
  const show = await replayShow(fromExport, file.key);
  if (!show || !(await canInProject(userId, show, 'edit'))) return { ok: false, status: 404, message: 'Not found' };
  const privacy = webinarFacts(w, session);
  if (fromExport) {
    privacy.push(...(await takeFacts(fromExport.recordingId)));
    if (!(await downloadAllowed(userId, fromExport)).ok) privacy.push('review');
  }
  const track = fromExport ? null : await Track.findOne({ s3Key: file.key }).select('duration size').lean<{ duration?: number; size?: number }>();
  const vtt = fromExport?.files?.find(isVtt);
  return {
    ok: true,
    source: {
      kind: 'webinar', ownerId: String(w.userId), projectId: String(show), exportId: fromExport ? String(fromExport._id) : null, webinarId: String(w._id), sessionId: String(session._id),
      recordingId: fromExport?.recordingId ? String(fromExport.recordingId) : null, editId: fromExport?.editId ? String(fromExport.editId) : null,
      title: cleanTitle(session.name, 'Webinar replay'),
      video: { key: file.key, name: file.name, sizeBytes: fromExport?.files?.[0]?.sizeBytes ?? track?.size ?? (await objectSize(file.key)) ?? 0, durationSec: fromExport?.durationSec ?? track?.duration ?? 0 },
      chapters: fromExport?.chapters ?? [], captions: vtt ? { key: vtt.key } : fromExport?.subtitleCues?.length ? { cues: fromExport.subtitleCues } : null,
      quiz: await quizOf(session._id as Id), privacy,
    },
  };
}
