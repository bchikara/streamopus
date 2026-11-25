import mongoose from 'mongoose';
import { Project, Recording, type IRecording } from '../../models/Project';
import type { IMultitrack, IMultitrackFile, MultitrackRole } from '../../models/Multitrack';
import type { MediaProbe } from '../media/probe';
import { logger } from '../../utils/logger';
import { canInProject } from '../workspaceAccess';
import { enqueueMultitrack } from '../../queues/multitrackSyncQueue';

/**
 * Several files of one moment, added together from the Library ("Together,
 * same moment" in Add recordings; Riverside's "combine into one multitrack
 * recording"). The take is made first with a slot per file and a person per
 * name; each upload then lands in its slot (both upload routes, with the
 * `multitrack` field), and when the last one is in the sync job runs
 * (queues/multitrackSyncQueue.ts -> services/multitrack/multitrackJob.ts).
 */

export const MAX_FILES = 12;
const ROLES: MultitrackRole[] = ['camera', 'mic', 'sync'];

export interface NewFile { name: string; size: number; person: string; role: MultitrackRole }
export class MultitrackError extends Error { constructor(readonly status: number, message: string) { super(message); } }

/** Checks the body of POST /api/recordings/multitrack. */
export function readFiles(body: unknown): NewFile[] {
  const files = (body as { files?: unknown })?.files;
  if (!Array.isArray(files) || files.length < 2 || files.length > MAX_FILES) throw new MultitrackError(400, `Choose 2 to ${MAX_FILES} files to put together.`);
  return files.map((f) => {
    const x = f as Record<string, unknown>;
    const name = typeof x.name === 'string' ? x.name.trim().slice(0, 255) : '';
    const person = typeof x.person === 'string' ? x.person.trim().slice(0, 80) : '';
    const role = ROLES.includes(x.role as MultitrackRole) ? (x.role as MultitrackRole) : null;
    const size = Number(x.size);
    if (!name || !person || !role || !(size >= 0)) throw new MultitrackError(400, 'Each file needs a person and what it is.');
    return { name, size, person, role };
  });
}

/** The take with one slot per file and one person per name (the same name twice is one person: their camera and their mic). */
export async function createMultitrack(input: { projectId: string; name: string; files: NewFile[] }): Promise<IRecording> {
  if (input.files.every((f) => f.role === 'sync')) throw new MultitrackError(400, 'At least one file must be a camera or a mic.');
  const people = new Map<string, { id: mongoose.Types.ObjectId; name: string }>();
  for (const f of input.files) {
    const key = f.person.toLowerCase();
    if (!people.has(key)) people.set(key, { id: new mongoose.Types.ObjectId(), name: f.person });
  }
  const files: IMultitrackFile[] = input.files.map((f, slot) => {
    const p = people.get(f.person.toLowerCase()) as { id: mongoose.Types.ObjectId; name: string };
    return { slot, name: f.name, size: f.size, role: f.role, personId: p.id, personName: p.name, nudgeMs: 0 };
  });
  const multitrack: IMultitrack = { state: 'uploading', files, rev: 0 };
  const now = new Date();
  const recording = new Recording({
    projectId: input.projectId,
    name: input.name.slice(0, 200) || 'Recording',
    duration: 0, trackIds: [], tracks: [],
    status: 'processing',
    prep: { state: 'preparing', editable: false, step: 'uploading', startedAt: now, transcript: 'waiting' },
    multitrack,
    // Who is in it, by the names given: the editor, the Library and the transcript's speakers read these.
    participants: Array.from(people.values())
      .filter((p) => files.some((f) => String(f.personId) === String(p.id) && f.role !== 'sync'))
      .map((p) => ({ participantId: p.id, participantName: p.name, role: 'guest', tracks: [], recordingStart: now })),
  });
  await recording.save();
  await Project.updateOne({ _id: input.projectId }, { $push: { recordings: recording._id } });
  logger.info('Multitrack take created', { recordingId: String(recording._id), files: files.length, people: people.size });
  return recording;
}

/** `multitrack` upload field: "<recordingId>:<slot>". */
export function parseSlot(value: unknown): { recordingId: string; slot: number } | null {
  if (typeof value !== 'string') return null;
  const m = /^([0-9a-f]{24}):(\d{1,2})$/i.exec(value.trim());
  return m ? { recordingId: m[1], slot: Number(m[2]) } : null;
}

/**
 * Whether `userId` may send a file into this slot: the take is in a show of
 * theirs, the slot exists and is still empty. Checked when the upload starts
 * and again when it lands.
 */
export async function slotOpen(userId: string, recordingId: string, slot: number): Promise<boolean> {
  const rec = await Recording.findById(recordingId).select('projectId multitrack.state multitrack.files').lean<{ projectId: mongoose.Types.ObjectId; multitrack?: IMultitrack }>();
  const file = rec?.multitrack?.files?.[slot];
  if (!rec || !file || file.r2Key || rec.multitrack?.state !== 'uploading') return false;
  return canInProject(userId, rec.projectId, 'edit');
}

/**
 * A file has landed in its slot (both upload routes, after it was read by
 * content). When it is the last one, the sync starts. Returns the take.
 */
export async function attachFile(input: { userId: string; recordingId: string; slot: number; r2Key: string; size: number; probe: MediaProbe }): Promise<IRecording> {
  if (!(await slotOpen(input.userId, input.recordingId, input.slot))) throw new MultitrackError(409, 'This file is not expected for that recording.');
  const at = `multitrack.files.${input.slot}`;
  const { probe } = input;
  await Recording.updateOne(
    { _id: input.recordingId, [`${at}.r2Key`]: { $exists: false } },
    { $set: { [`${at}.r2Key`]: input.r2Key, [`${at}.size`]: input.size, [`${at}.kind`]: probe.kind, [`${at}.mimeType`]: probe.mimeType, [`${at}.arrivedAt`]: new Date() } },
  );
  const rec = await Recording.findById(input.recordingId);
  if (!rec?.multitrack) throw new MultitrackError(404, 'Recording not found');
  if (rec.multitrack.files.every((f) => f.r2Key)) {
    // Claimed once: only the upload that flips the state starts the sync.
    const claimed = await Recording.updateOne({ _id: rec._id, 'multitrack.state': 'uploading' }, { $set: { 'multitrack.state': 'syncing', 'prep.step': 'syncing' } });
    if (claimed.modifiedCount === 1) {
      await enqueueMultitrack({ recordingId: String(rec._id), mode: 'sync', rev: 0 });
    }
  }
  return rec;
}

/** What the Library shows: each file, where it went, how sure. */
export function multitrackView(m: IMultitrack) {
  return {
    state: m.state, error: m.error, reference: m.reference,
    files: m.files.map((f) => ({
      slot: f.slot, name: f.name, person: f.personName, role: f.role, arrived: Boolean(f.r2Key),
      found: f.found, offsetMs: f.padSec !== undefined ? Math.round(f.padSec * 1e4) / 10 : undefined,
      confidence: f.confidence, driftPpm: f.driftPpm, nudgeMs: f.nudgeMs ?? 0, checkMs: f.checkMs, reason: f.reason, fps: f.fps,
      reference: m.reference === f.slot,
    })),
  };
}

const MAX_NUDGE_MS = 10 * 60 * 1000;

/** Reads `{ nudges: [{ slot, nudgeMs }] }`: the nudge of each file, absolute, in milliseconds. */
export function readNudges(body: unknown, files: IMultitrackFile[]): Map<number, number> {
  const list = (body as { nudges?: unknown })?.nudges;
  if (!Array.isArray(list) || list.length === 0) throw new MultitrackError(400, 'Nothing to move.');
  const out = new Map<number, number>();
  for (const n of list) {
    const x = n as { slot?: unknown; nudgeMs?: unknown };
    const slot = Number(x.slot); const ms = Number(x.nudgeMs);
    if (!Number.isInteger(slot) || !files[slot] || !Number.isFinite(ms) || Math.abs(ms) > MAX_NUDGE_MS) throw new MultitrackError(400, 'A file can be moved by up to 10 minutes.');
    out.set(slot, Math.round(ms * 10) / 10);
  }
  return out;
}
