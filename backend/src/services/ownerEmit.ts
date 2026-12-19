import mongoose from 'mongoose';
import { Project, Recording } from '../models/Project';
import { getIOSafe } from './socketService';
import { logger } from '../utils/logger';

/**
 * Progress from background jobs (processing, transcription, waveforms,
 * translation, queue positions) goes only to the person whose recording it
 * is, through their own socket room. These used to be broadcast to every
 * connected user, recording ids and names included.
 */

const owners = new Map<string, { userId: string | null; at: number }>();
const TTL_MS = 10 * 60 * 1000;

async function ownerOf(recordingId: string): Promise<string | null> {
  const hit = owners.get(recordingId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.userId;
  let userId: string | null = null;
  if (mongoose.Types.ObjectId.isValid(recordingId)) {
    const rec = await Recording.findById(recordingId).select('projectId').lean<{ projectId?: unknown }>();
    const project = rec?.projectId ? await Project.findById(rec.projectId).select('userId').lean<{ userId?: unknown }>() : null;
    userId = project?.userId ? String(project.userId) : null;
  }
  if (owners.size > 5000) owners.clear();
  owners.set(recordingId, { userId, at: Date.now() });
  return userId;
}

export function emitToRecordingOwner(event: string, data: unknown): void {
  const io = getIOSafe();
  const recordingId = (data as { recordingId?: unknown } | null)?.recordingId;
  if (!io || recordingId === undefined || recordingId === null) return;
  void ownerOf(String(recordingId))
    .then((userId) => { if (userId) io.to(`user:${userId}`).emit(event, data); })
    .catch((e: Error) => logger.debug('Owner emit skipped', { event, error: e.message }));
}
