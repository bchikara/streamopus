import mongoose from 'mongoose';
import { MultipartUpload } from '../models/MultipartUpload';
import { Recording } from '../models/Project';
import Session from '../models/Session';
import { addTakeAssemblyJob } from '../queues/takeAssemblyQueue';
import { ensureRecording, readTakePart, setTakePart, takeLocked } from './takeParts';
import { isAudioOnlyTake } from './recordingMode';
import { takePausesOf } from './takeControl';
import { takeRefused } from '../controllers/takeController';
import { socketRef } from './socketRef';
import { autoDeclareDue, planDeclare, UPLOAD_GRACE_MS, type SegmentRow } from '../utils/autoDeclare';
import { UPLOAD_WATCH_WINDOW_MS } from '../utils/uploadNotice';
import type { TakeStream } from './takeGaps';
import { logger } from '../utils/logger';
import { runTick } from './monitoring/jobs';
import { notifyUploaderUnfinished } from './uploadNotice';

/**
 * A closed browser never leaves a take waiting (rules: utils/autoDeclare.ts). Every minute: each person's take
 * upload that went quiet after the take stopped, with nobody of theirs connected, is declared by the server with
 * what arrived; take assembly fills the rest from the backup copy (withBackup) or records it as a gap. The part is
 * marked `auto` so the device, if it comes back, sends only what is missing and the part is assembled again from
 * its own recording (controllers/takeController.ts completeTake, `upgradedAt`).
 *
 * Before (2026-12-18): nothing assembled a person's part until their own browser declared it. A closed tab with
 * unsent parts left the take "processing" until that person reopened that session's studio; the backup copy only
 * stepped in REC_BACKUP_WAIT_MIN (30) minutes after its files were saved, and only for someone whose part was never
 * declared, replacing their whole recording. With no backup copy (egress not running, Free plan), never.
 */

interface Row { recordingClientId: string; userId: mongoose.Types.ObjectId; projectId: mongoose.Types.ObjectId; sessionId?: mongoose.Types.ObjectId; streamType: TakeStream; segmentIndex: number; segmentStartMs?: number; status: string; updatedAt: Date }
interface Person { clientId: string; userId: string; projectId: string; sessionId?: string; last: number; rows: Row[] }

function people(rows: Row[]): Person[] {
  const by = new Map<string, Person>();
  for (const r of rows) {
    const key = `${r.recordingClientId}:${String(r.userId)}`;
    const p = by.get(key) ?? { clientId: r.recordingClientId, userId: String(r.userId), projectId: String(r.projectId), sessionId: r.sessionId ? String(r.sessionId) : undefined, last: 0, rows: [] };
    p.last = Math.max(p.last, +new Date(r.updatedAt));
    p.rows.push(r);
    by.set(key, p);
  }
  return [...by.values()];
}

async function connected(userId: string): Promise<boolean> {
  const io = socketRef();
  if (!io) return false;
  try { return (await io.in(`user:${userId}`).fetchSockets()).length > 0; } catch { return false; }
}

/** The take's length on its own clock, from the backup copy's times or the session's last take. */
async function takeLengthMs(clientId: string, sessionId?: string): Promise<number | null> {
  const rec = await Recording.findOne({ tempRecordingId: clientId }).select('backupCopy.takeStartMs backupCopy.takeEndMs').lean<{ backupCopy?: { takeStartMs?: number; takeEndMs?: number } }>();
  const b = rec?.backupCopy;
  if (b?.takeStartMs && b.takeEndMs) return b.takeEndMs - b.takeStartMs;
  if (!sessionId) return null;
  const s = await Session.findById(sessionId).select('recordingStartTime recordingEndTime activeRecordingId').lean<{ recordingStartTime?: Date; recordingEndTime?: Date }>();
  return s?.recordingStartTime && s.recordingEndTime ? +s.recordingEndTime - +s.recordingStartTime : null;
}

/** Declares one person's part with what arrived. Returns false when it was not this pass's to do. */
export async function autoDeclare(p: Person, now = Date.now()): Promise<boolean> {
  const rec = await Recording.findOne({ tempRecordingId: p.clientId, projectId: p.projectId }).select('_id name').lean<{ _id: mongoose.Types.ObjectId; name: string }>();
  const declared = Boolean(rec && await readTakePart(rec._id, p.userId));
  const recording = Boolean(p.sessionId && await Session.exists({ _id: p.sessionId, recordingActive: true, activeRecordingId: p.clientId }));
  if (!autoDeclareDue({ lastActivityMs: p.last, now, recording, declared, connected: await connected(p.userId) })) return false;
  if (await takeRefused(p.sessionId, p.clientId, p.userId)) return false;
  if (rec && await takeLocked(rec._id)) return false;
  const rows: SegmentRow[] = p.rows.map((r) => ({ streamType: r.streamType, segmentIndex: r.segmentIndex, segmentStartMs: r.segmentStartMs, completed: r.status === 'completed' }));
  const lengthMs = await takeLengthMs(p.clientId, p.sessionId);
  const plan = planDeclare(rows, lengthMs);
  const session = p.sessionId ? await Session.findById(p.sessionId).select('name').lean<{ name?: string }>() : null;
  const data = {
    recordingClientId: p.clientId, userId: p.userId, projectId: p.projectId, sessionId: p.sessionId,
    name: session?.name || 'Recording',
    streams: Object.fromEntries(plan.usable.map((s) => [s, plan.streams[s]])) as Partial<Record<TakeStream, number>>,
    ...(Object.keys(plan.lost).length ? { lost: plan.lost } : {}),
    audioOnly: await isAudioOnlyTake(p.sessionId, p.clientId),
  };
  const pauses = await takePausesOf(p.sessionId, p.clientId);
  const recording2 = await ensureRecording({ ...data, ...(pauses.length ? { pauses } : {}) });
  const auto = { at: new Date(now), lostSec: plan.usable.length ? plan.lostSec : Math.round((lengthMs ?? 0) / 1000) };
  // Only their device holds the rest: tell them where to open Cue (a guest with an address too).
  if (plan.lostSec > 0 || !plan.usable.length) await notifyUploaderUnfinished(p.clientId, p.userId);
  if (!plan.usable.length) {
    // Nothing of theirs finished: no own file to build. An error part lets the backup copy, if any, become their recording (backupCopy settle).
    await setTakePart(String(recording2._id), p.userId, 'error', "Upload didn't finish");
    await Recording.updateOne({ _id: recording2._id }, { $set: { [`takeParts.${p.userId}.auto`]: auto } });
    logger.warn('Take part closed without media: the device never finished any segment', { recordingId: String(recording2._id), take: p.clientId });
    return true;
  }
  await setTakePart(String(recording2._id), p.userId, 'assembling');
  await Recording.updateOne({ _id: recording2._id }, { $set: { [`takeParts.${p.userId}.auto`]: auto } });
  await addTakeAssemblyJob({ ...data, ...(pauses.length ? { pauses } : {}) });
  logger.info('Take part declared by the server: the device left with parts unsent', { recordingId: String(recording2._id), take: p.clientId, lostSec: plan.lostSec });
  return true;
}

/** One pass over every take upload that went quiet in the watch window. Returns how many parts it declared. */
export async function autoDeclareQuietTakes(now = Date.now()): Promise<number> {
  const rows = await MultipartUpload.find({
    recordingClientId: { $type: 'string' }, segmentIndex: { $exists: true, $ne: null }, phoneCameraId: { $exists: false },
    updatedAt: { $gte: new Date(now - UPLOAD_WATCH_WINDOW_MS) },
  }).select('recordingClientId userId projectId sessionId streamType segmentIndex segmentStartMs status updatedAt').lean<Row[]>();
  let declared = 0;
  for (const p of people(rows)) {
    if (now - p.last < UPLOAD_GRACE_MS) continue;
    try {
      if (await autoDeclare(p, now)) declared++;
    } catch (error) {
      logger.warn('Take part could not be declared by the server', { take: p.clientId, error: (error as Error).message });
    }
  }
  return declared;
}

export function startAutoDeclareWatch(): void {
  const tick = () => void runTick('take-auto-declare', () => autoDeclareQuietTakes());
  setInterval(tick, 60_000).unref();
}
