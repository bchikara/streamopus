import { createHash } from 'crypto';
import mongoose from 'mongoose';
import { WebhookDelivery, WebhookEndpoint } from '../../models/Webhook';
import { Project, Recording } from '../../models/Project';
import { workspaceIdOfDoc } from '../activity';
import { logger } from '../../utils/logger';
import type { WebhookEvent, WebhookPayload } from '../../utils/webhookRules';
import { isMeetingPost, isMeetingTake } from '../publicApi/noMeetings';

/**
 * Turns something that happened into deliveries for the workspace's
 * endpoints that asked for it. Called by the jobs once their work is saved
 * (services/notifyEvents.ts, services/social/runPost.ts); never throws and
 * does nothing (no queue loaded) when no endpoint listens. The event id is
 * derived from what happened (`dedupeKey`), so a job that runs twice makes
 * one delivery per endpoint. Team meetings never make an event: a take made
 * in a meeting session, and a post made from one, are not part of the public
 * API (services/publicApi/noMeetings.ts).
 */

type Id = mongoose.Types.ObjectId;
export const DELIVERY_KEEP_MS = 30 * 86_400_000;

export const eventIdOf = (dedupeKey: string): string => `evt_${createHash('sha256').update(dedupeKey).digest('hex').slice(0, 24)}`;

export function payloadOf(eventId: string, type: string, workspaceId: Id | string, data: Record<string, unknown>, now = Date.now()): string {
  const body: WebhookPayload = { id: eventId, type, created: Math.floor(now / 1000), workspace_id: String(workspaceId), data };
  return JSON.stringify(body);
}

/** Makes the delivery rows and queues them; returns how many were made. */
export async function emitEvent(workspaceId: Id | string | null, type: WebhookEvent, dedupeKey: string, data: Record<string, unknown>): Promise<number> {
  try {
    if (!workspaceId) return 0;
    const wsId = new mongoose.Types.ObjectId(String(workspaceId));
    const endpoints = await WebhookEndpoint.find({ workspaceId: wsId, enabled: true, events: type }).select('_id').lean<Array<{ _id: Id }>>();
    if (!endpoints.length) return 0;
    const eventId = eventIdOf(`${type}:${dedupeKey}`);
    const payload = payloadOf(eventId, type, wsId, data);
    const { enqueueDelivery } = await import('../../queues/webhookQueue');
    let made = 0;
    for (const ep of endpoints) {
      try {
        const d = await WebhookDelivery.create({ endpointId: ep._id, workspaceId: wsId, eventId, eventType: type, payload, purgeAt: new Date(Date.now() + DELIVERY_KEEP_MS) });
        await enqueueDelivery(String(d._id));
        made++;
      } catch (e) {
        if ((e as { code?: number }).code !== 11000) throw e;
      }
    }
    return made;
  } catch (error) {
    logger.warn('Webhook event not sent', { type, error: (error as Error).message });
    return 0;
  }
}

/** The take's workspace and the plain fields every recording event carries; null for a meeting take (no event). */
async function aboutRecording(recordingId: string): Promise<{ wsId: Id | null; rec: { id: string; show_id: string; session_id: string | null; name: string; duration_sec: number } } | null> {
  if (!mongoose.Types.ObjectId.isValid(recordingId)) return null;
  const r = await Recording.findById(recordingId).select('projectId sessionId name duration deletedAt').lean<{ projectId?: Id; sessionId?: Id; name?: string; duration?: number; deletedAt?: Date | null }>();
  if (!r?.projectId || r.deletedAt || (await isMeetingTake(recordingId))) return null;
  const show = await Project.findById(r.projectId).select('userId workspaceId').lean<{ userId?: Id; workspaceId?: Id }>();
  return {
    wsId: show ? await workspaceIdOfDoc(show) : null,
    rec: { id: recordingId, show_id: String(r.projectId), session_id: r.sessionId ? String(r.sessionId) : null, name: r.name ?? '', duration_sec: Number(r.duration) || 0 },
  };
}

/** recording.ready / transcript.ready / clips.ready for one take (none for a meeting take). Never throws. */
export async function emitRecordingEvent(type: 'recording.ready' | 'transcript.ready' | 'clips.ready', recordingId: string, dedupe: string, extra: Record<string, unknown> = {}): Promise<void> {
  try {
    const a = await aboutRecording(recordingId);
    if (a) await emitEvent(a.wsId, type, `${recordingId}:${dedupe}`, { recording: a.rec, ...extra });
  } catch (error) {
    logger.warn('Webhook event not sent', { type, error: (error as Error).message });
  }
}

/** post.published / post.failed (none for a post made from meeting content). Never throws. */
export async function emitPostEvent(post: { workspaceId?: Id | null; recordingId?: unknown; source: { kind: string; id: unknown } }, type: 'post.published' | 'post.failed', dedupe: string, data: Record<string, unknown>): Promise<void> {
  try {
    if (await isMeetingPost(post)) return;
    await emitEvent(post.workspaceId ?? null, type, dedupe, data);
  } catch (error) {
    logger.warn('Webhook event not sent', { type, error: (error as Error).message });
  }
}
