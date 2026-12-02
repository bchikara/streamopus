import { Project, Recording } from '../models/Project';
import { notify } from './notify';
import { logger } from '../utils/logger';
import { emitRecordingEvent } from './webhooks/emit';

/**
 * The events that reach a person's inbox, in their words, each with the page
 * it opens. Called by the jobs once their work is saved; every function here
 * resolves (never rejects), so a job can call it without a try.
 */

interface TakeInfo { userId: string; name: string; link: string }

/** Who owns a take, its name, and the Library page that opens it. */
async function takeInfo(recordingId: string): Promise<TakeInfo | null> {
  const rec = await Recording.findById(recordingId).select('projectId sessionId name').lean<{ projectId?: unknown; sessionId?: unknown; name?: string }>();
  if (!rec?.projectId) return null;
  const project = await Project.findById(rec.projectId).select('userId').lean<{ userId?: unknown }>();
  if (!project?.userId) return null;
  const key = rec.sessionId ? String(rec.sessionId) : `rec-${recordingId}`;
  return { userId: String(project.userId), name: rec.name || 'Your recording', link: `/dashboard/library/${key}?take=${recordingId}` };
}

async function aboutTake(recordingId: string, run: (t: TakeInfo) => Promise<void>): Promise<void> {
  try {
    const t = await takeInfo(recordingId);
    if (t) await run(t);
  } catch (error) {
    logger.warn('Take notification skipped', { recordingId, error: (error as Error).message });
  }
}

/** The inbox line, plus the public API's webhooks (services/webhooks/emit.ts) for the take's workspace. */
export async function notifyTakeReady(recordingId: string): Promise<void> {
  await emitRecordingEvent('recording.ready', recordingId, 'ready');
  return aboutTake(recordingId, (t) => notify(t.userId, 'take_ready', {
    title: `${t.name} is ready to edit`, link: t.link, dedupeKey: `take_ready:${recordingId}`,
  }));
}

export function notifyUploadFailed(recordingId: string, message: string): Promise<void> {
  return aboutTake(recordingId, (t) => notify(t.userId, 'upload_failed', {
    title: `${t.name} could not be prepared`, body: message, link: t.link, dedupeKey: `upload_failed:${recordingId}`,
  }));
}

/** `version` tells a new transcript (written again later) from a retry of the same one. */
export async function notifyTranscriptReady(recordingId: string, version: number): Promise<void> {
  await emitRecordingEvent('transcript.ready', recordingId, String(version));
  return aboutTake(recordingId, (t) => notify(t.userId, 'transcript_ready', {
    title: `The transcript of ${t.name} is ready`, link: t.link, dedupeKey: `transcript_ready:${recordingId}:${version}`,
  }));
}

export async function notifyClipsReady(recordingId: string, count: number, detector: string): Promise<void> {
  await emitRecordingEvent('clips.ready', recordingId, detector, { clip_count: count });
  return aboutTake(recordingId, (t) => notify(t.userId, 'clips_ready', {
    title: `${count} clip ${count === 1 ? 'idea' : 'ideas'} found in ${t.name}`, link: t.link, dedupeKey: `clips_ready:${recordingId}:${detector}`,
  }));
}

export interface EndedExport { _id: unknown; userId?: unknown; editId?: unknown; name: string; kind?: string }

export async function notifyExportEnded(row: EndedExport, status: 'ready' | 'error', message?: string): Promise<void> {
  if (!row.userId) return;
  const exportId = String(row._id);
  const link = row.editId ? `/dashboard/edit/${String(row.editId)}?export=1` : undefined;
  if (status === 'ready') {
    await notify(String(row.userId), 'export_ready', { title: `${row.name} is exported`, body: 'Your file is ready to download.', link, dedupeKey: `export_ready:${exportId}` });
  } else {
    await notify(String(row.userId), 'export_failed', { title: `${row.name} could not be exported`, body: message, link, dedupeKey: `export_failed:${exportId}` });
  }
}

/** The host hears when someone comes in by the guest or producer link (once per person per session). */
export async function notifyGuestJoined(session: { _id: unknown; userId?: unknown; name?: string }, guest: { userId: string; name: string; role: string }): Promise<void> {
  if (!session.userId || String(session.userId) === guest.userId) return;
  const sessionId = String(session._id);
  await notify(String(session.userId), 'guest_joined', {
    title: `${guest.name} joined ${session.name || 'your session'}`, body: guest.role === 'producer' ? 'As a producer.' : undefined,
    link: `/studio/${sessionId}`, dedupeKey: `guest_joined:${sessionId}:${guest.userId}`,
  });
}
