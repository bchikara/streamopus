import mongoose from 'mongoose';
import { MultipartUpload } from '../models/MultipartUpload';
import { Notification } from '../models/Notification';
import { Project, Recording } from '../models/Project';
import Session from '../models/Session';
import User from '../models/User';
import { notify } from './notify';
import { socketRef } from './socketRef';
import {
  isNoticeStage, isStalled, uploadNoticeAction, uploadNoticeKey, uploadNoticeText, uploaderNoticeKey, uploaderNoticeText,
  UPLOAD_STALL_MS, UPLOAD_WATCH_WINDOW_MS, type UploadNoticeEvent,
} from '../utils/uploadNotice';
import { logger } from '../utils/logger';
import { runTick } from './monitoring/jobs';

/**
 * Tells the host when a take upload from someone in their studio (or their
 * own) did not finish, and takes the line back when it finishes after all.
 * The server learns it from what the upload endpoints already record: the
 * parts arriving (MultipartUpload.updatedAt), the take being declared and
 * assembled (Recording.takeParts). Rules in utils/uploadNotice.ts.
 *
 *   stalled  the watch below: no part for 15 min, take never declared
 *   gaps     assembly saved the take around segments that never arrived
 *   failed   assembly gave up on this person's part
 *   complete their part was assembled whole: the line goes
 */

interface Where { ownerId: string; who: string | null; link: string; showName: string }

/** The show's owner, the uploader's name (null when it is the owner) and the page that opens the take. */
async function whereOf(clientId: string, userId: string): Promise<Where | null> {
  const upload = await MultipartUpload.findOne({ recordingClientId: clientId, userId }).select('projectId sessionId')
    .lean<{ projectId?: unknown; sessionId?: unknown }>();
  if (!upload?.projectId) return null;
  const project = await Project.findById(upload.projectId).select('userId name').lean<{ userId?: unknown; name?: string }>();
  if (!project?.userId) return null;
  const ownerId = String(project.userId);
  const rec = await Recording.findOne({ projectId: upload.projectId, tempRecordingId: clientId }).select('_id').lean<{ _id: unknown }>();
  const sessionKey = upload.sessionId ? String(upload.sessionId) : rec ? `rec-${String(rec._id)}` : null;
  const link = sessionKey ? `/dashboard/library/${sessionKey}${rec ? `?take=${String(rec._id)}` : ''}` : '/dashboard/library';
  const showName = project.name?.trim() || 'your show';
  if (ownerId === userId) return { ownerId, who: null, link, showName };
  const person = await User.findById(userId).select('name').lean<{ name?: string }>();
  return { ownerId, who: person?.name?.trim() || 'a guest', link, showName };
}

const changed = (ownerId: string) => socketRef()?.to(`user:${ownerId}`).emit('notifications-changed', {});

/**
 * The person who recorded it (a guest with an account or email too) gets their own line while it is
 * stalled: only their device holds the rest. It opens Cue, which resumes the upload from that device's
 * local copy (frontend lib/recording/backgroundResume.ts). Any later event takes the line back.
 */
async function uploaderLine(clientId: string, userId: string, event: UploadNoticeEvent, where: Where): Promise<void> {
  if (!where.who || !mongoose.Types.ObjectId.isValid(userId)) return;
  const dedupeKey = uploaderNoticeKey(clientId, userId);
  if (event !== 'stalled') {
    const gone = await Notification.deleteOne({ userId, dedupeKey });
    if (gone.deletedCount) changed(userId);
    return;
  }
  await notify(userId, 'upload_unfinished', { ...uploaderNoticeText(where.showName), link: `/dashboard?resume=${encodeURIComponent(clientId)}`, dedupeKey, stage: 'stalled' }, { mustEmail: true });
}

/** The person who recorded is told their recording did not finish (the server went on without the rest). Never throws. */
export async function notifyUploaderUnfinished(clientId: string, userId: string): Promise<void> {
  try {
    const where = await whereOf(clientId, userId);
    if (where) await uploaderLine(clientId, userId, 'stalled', where);
  } catch (error) {
    logger.warn('Uploader notice skipped', { clientId, error: (error as Error).message });
  }
}

/** Moves the host's line for this person's take on by one event. Never throws. */
export async function applyUploadNotice(clientId: string, userId: string, event: UploadNoticeEvent, gaps = 0): Promise<void> {
  try {
    const where = await whereOf(clientId, userId);
    if (!where || !mongoose.Types.ObjectId.isValid(where.ownerId)) return;
    await uploaderLine(clientId, userId, event, where);
    const dedupeKey = uploadNoticeKey(clientId, userId);
    const existing = await Notification.findOne({ userId: where.ownerId, dedupeKey }).select('_id stage').lean<{ _id: unknown; stage?: string }>();
    const prev = existing ? (isNoticeStage(existing.stage) ? existing.stage : 'stalled') : null;
    const action = uploadNoticeAction(prev, event);
    if (action === 'skip' || event === 'complete') {
      if (action === 'remove' && existing) { await Notification.deleteOne({ _id: existing._id }); changed(where.ownerId); }
      return;
    }
    const text = uploadNoticeText(event, where.who, gaps);
    if (action === 'create') {
      await notify(where.ownerId, 'upload_unfinished', { ...text, link: where.link, dedupeKey, stage: event });
    } else if (action === 'retitle' && existing) {
      await Notification.updateOne({ _id: existing._id }, { $set: { ...text, link: where.link, stage: event, read: false } });
      changed(where.ownerId);
    }
  } catch (error) {
    logger.warn('Upload notice skipped', { clientId, event, error: (error as Error).message });
  }
}

interface UploadRow { recordingClientId: string; userId: unknown; sessionId?: unknown; status: string; updatedAt: Date }

/** Every person's take upload in the watch window: open or not, last activity, session. */
function groupUploads(rows: UploadRow[]): Map<string, { clientId: string; userId: string; sessionId?: string; open: boolean; last: number }> {
  const groups = new Map<string, { clientId: string; userId: string; sessionId?: string; open: boolean; last: number }>();
  for (const r of rows) {
    const key = `${r.recordingClientId}:${String(r.userId)}`;
    const g = groups.get(key) ?? { clientId: r.recordingClientId, userId: String(r.userId), sessionId: r.sessionId ? String(r.sessionId) : undefined, open: false, last: 0 };
    g.open = g.open || (r.status !== 'completed' && r.status !== 'aborted');
    g.last = Math.max(g.last, +new Date(r.updatedAt));
    groups.set(key, g);
  }
  return groups;
}

/** One pass of the watch: a line for each take upload that went quiet. Returns how many were flagged. */
export async function sweepUnfinishedUploads(now = Date.now()): Promise<number> {
  const quiet = await MultipartUpload.distinct('recordingClientId', {
    segmentIndex: { $exists: true, $ne: null }, status: { $in: ['pending', 'uploading', 'failed'] },
    updatedAt: { $lte: new Date(now - UPLOAD_STALL_MS), $gte: new Date(now - UPLOAD_WATCH_WINDOW_MS) },
  }) as string[];
  if (!quiet.length) return 0;
  const rows = await MultipartUpload.find({ recordingClientId: { $in: quiet }, segmentIndex: { $exists: true, $ne: null } })
    .select('recordingClientId userId sessionId status updatedAt').lean<UploadRow[]>();
  const groups = groupUploads(rows);
  const recs = await Recording.find({ tempRecordingId: { $in: quiet } }).select('tempRecordingId takeParts')
    .lean<Array<{ tempRecordingId: string; takeParts?: Record<string, { status?: 'assembling' | 'ready' | 'error' }> }>>();
  const partOf = (clientId: string, userId: string) => recs.find((r) => r.tempRecordingId === clientId)?.takeParts?.[userId]?.status ?? null;
  const sessionIds = [...new Set([...groups.values()].map((g) => g.sessionId).filter((s): s is string => Boolean(s)))];
  const live = new Set((await Session.find({ _id: { $in: sessionIds }, recordingActive: true }).select('_id').lean<Array<{ _id: unknown }>>()).map((s) => String(s._id)));
  let flagged = 0;
  for (const g of groups.values()) {
    const stalled = isStalled({ lastActivityMs: g.last, now, open: g.open, part: partOf(g.clientId, g.userId), recording: Boolean(g.sessionId && live.has(g.sessionId)) });
    if (!stalled) continue;
    await applyUploadNotice(g.clientId, g.userId, 'stalled');
    flagged++;
  }
  return flagged;
}

const EVERY_MS = 5 * 60 * 1000;

export function startUploadWatch(): void {
  const tick = () => void runTick('upload-watch', () => sweepUnfinishedUploads());
  setInterval(tick, EVERY_MS).unref();
  setTimeout(tick, 60_000).unref();
}
