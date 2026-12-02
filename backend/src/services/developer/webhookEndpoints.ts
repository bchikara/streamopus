import mongoose from 'mongoose';
import { WebhookDelivery, WebhookEndpoint, type IWebhookDelivery, type IWebhookEndpoint } from '../../models/Webhook';
import { seal } from '../../utils/secretBox';
import { can, type WorkspaceRole } from '../../utils/workspaceRoles';
import { makeSecret, MAX_ENDPOINTS_PER_WORKSPACE, PING_EVENT, readEndpointUrl, readEvents } from '../../utils/webhookRules';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { checkTarget, DeliveryRefused, strictPolicy } from '../webhooks/deliver';
import { DELIVERY_KEEP_MS, eventIdOf, payloadOf } from '../webhooks/emit';
import { DeveloperError } from './apiKeys';
import { recordActivity } from '../activity';
import { endpointLogName } from '../../utils/activityRules';

/**
 * Webhook endpoints of a workspace: added, changed, turned on or off,
 * removed, secret rolled, test sent, delivery log read. Only owners and
 * admins manage them (a webhook sends workspace data to an address outside
 * Cue). Used by Settings > Developer (the current workspace) and by the
 * public API (the key's workspace, acting as the key's maker).
 */

type Id = mongoose.Types.ObjectId;
export interface Actor { userId: string; wsId: Id; role: WorkspaceRole | null }

export interface EndpointView {
  id: string; url: string; description: string; events: string[]; enabled: boolean; disabledReason: string | null;
  secretLast4: string; failingSince: string | null; lastDeliveryAt: string | null; lastStatus: number | null; createdAt: string;
}

export interface DeliveryView {
  id: string; eventId: string; eventType: string; test: boolean; status: IWebhookDelivery['status']; createdAt: string;
  nextAttemptAt: string | null; attempts: Array<{ at: string; status: number | null; error?: string; durationMs: number; manual?: boolean }>; lastResponse: string;
  /** The exact JSON body sent (ids and plain fields only; never a secret). */
  payload: string;
}

const iso = (d?: Date | null) => (d ? new Date(d).toISOString() : null);

export function endpointView(e: Pick<IWebhookEndpoint, 'url' | 'description' | 'events' | 'enabled' | 'disabledReason' | 'secretLast4' | 'failingSince' | 'lastDeliveryAt' | 'lastStatus' | 'createdAt'> & { _id: unknown }): EndpointView {
  return {
    id: String(e._id), url: e.url, description: e.description ?? '', events: e.events, enabled: e.enabled, disabledReason: e.disabledReason ?? null,
    secretLast4: e.secretLast4, failingSince: iso(e.failingSince), lastDeliveryAt: iso(e.lastDeliveryAt), lastStatus: e.lastStatus ?? null, createdAt: new Date(e.createdAt).toISOString(),
  };
}

export function deliveryView(d: Pick<IWebhookDelivery, 'eventId' | 'eventType' | 'test' | 'status' | 'createdAt' | 'nextAttemptAt' | 'attempts' | 'lastResponse' | 'payload'> & { _id: unknown }): DeliveryView {
  return {
    id: String(d._id), eventId: d.eventId, eventType: d.eventType, test: d.test, status: d.status, createdAt: new Date(d.createdAt).toISOString(),
    nextAttemptAt: iso(d.nextAttemptAt), lastResponse: d.lastResponse ?? '', payload: d.payload ?? '',
    attempts: (d.attempts ?? []).map((a) => ({
      at: new Date(a.at).toISOString(), status: a.status ?? null, durationMs: a.durationMs, ...(a.error ? { error: a.error } : {}), ...(a.manual ? { manual: true } : {}),
    })),
  };
}

type EndpointAction = 'webhook.created' | 'webhook.deleted' | 'webhook.secret_rolled';

/** One line in the workspace log, named by host only (utils/activityRules.ts endpointLogName); never the secret or the full address. */
function logEndpoint(a: Actor, action: EndpointAction, ep: Pick<IWebhookEndpoint, 'url' | 'events'> & { _id: unknown }): void {
  void recordActivity({
    actorId: a.userId, action, target: { kind: 'webhook', id: ep._id, name: endpointLogName(ep.url) }, where: { workspaceId: a.wsId },
    ...(action === 'webhook.created' ? { detail: ep.events.join(', ') } : {}),
  });
}

function mustManage(a: Actor): void {
  if (!can(a.role, 'members')) throw new DeveloperError(403, 'Only owners and admins can manage webhooks.');
}

async function endpointOf(a: Actor, id: unknown): Promise<IWebhookEndpoint> {
  mustManage(a);
  const ep = typeof id === 'string' && mongoose.Types.ObjectId.isValid(id) ? await WebhookEndpoint.findOne({ _id: id, workspaceId: a.wsId }) : null;
  if (!ep) throw new DeveloperError(404, 'That endpoint was not found.');
  return ep;
}

/** The URL checked for syntax and, through DNS, for a public address (again at every delivery). */
async function checkedUrl(raw: unknown): Promise<string> {
  const v = readEndpointUrl(raw, env.WEBHOOK_ALLOW_PRIVATE);
  if (!v.ok) throw new DeveloperError(400, v.message, 'invalid_url');
  try {
    await checkTarget(v.url.toString(), strictPolicy(env.WEBHOOK_ALLOW_PRIVATE));
  } catch (e) {
    if (e instanceof DeliveryRefused) throw new DeveloperError(400, e.message, 'url_refused');
    throw e;
  }
  return v.url.toString();
}

const readDescription = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, 120) : '');

export async function listEndpoints(a: Actor): Promise<EndpointView[]> {
  mustManage(a);
  const rows = await WebhookEndpoint.find({ workspaceId: a.wsId }).sort({ createdAt: -1 }).lean<Array<IWebhookEndpoint & { _id: Id }>>();
  return rows.map(endpointView);
}

export async function createEndpoint(a: Actor, body: unknown): Promise<{ endpoint: EndpointView; secret: string }> {
  mustManage(a);
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const events = readEvents(b.events);
  if (!events) throw new DeveloperError(400, 'Pick at least one event to send.', 'invalid_events');
  const url = await checkedUrl(b.url);
  if ((await WebhookEndpoint.countDocuments({ workspaceId: a.wsId })) >= MAX_ENDPOINTS_PER_WORKSPACE) {
    throw new DeveloperError(409, `A workspace can have ${MAX_ENDPOINTS_PER_WORKSPACE} webhook endpoints.`, 'limit_reached');
  }
  const secret = makeSecret();
  const row = await WebhookEndpoint.create({
    workspaceId: a.wsId, createdBy: new mongoose.Types.ObjectId(a.userId), url, description: readDescription(b.description), events,
    secretSealed: seal(secret, 'platform-tokens'), secretLast4: secret.slice(-4),
  });
  logger.info('Webhook endpoint added', { endpointId: String(row._id), workspaceId: String(a.wsId) });
  logEndpoint(a, 'webhook.created', row);
  return { endpoint: endpointView(row), secret };
}

export async function updateEndpoint(a: Actor, id: unknown, body: unknown): Promise<EndpointView> {
  const ep = await endpointOf(a, id);
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const set: Record<string, unknown> = {};
  if (b.url !== undefined) set.url = await checkedUrl(b.url);
  if (b.events !== undefined) {
    const events = readEvents(b.events);
    if (!events) throw new DeveloperError(400, 'Pick at least one event to send.', 'invalid_events');
    set.events = events;
  }
  if (b.description !== undefined) set.description = readDescription(b.description);
  if (typeof b.enabled === 'boolean') Object.assign(set, b.enabled ? { enabled: true, disabledReason: null, failingSince: null } : { enabled: false, disabledReason: null });
  const updated = await WebhookEndpoint.findByIdAndUpdate(ep._id, { $set: set }, { new: true });
  return endpointView(updated as IWebhookEndpoint);
}

export async function removeEndpoint(a: Actor, id: unknown): Promise<void> {
  const ep = await endpointOf(a, id);
  await Promise.all([WebhookEndpoint.deleteOne({ _id: ep._id }), WebhookDelivery.deleteMany({ endpointId: ep._id })]);
  logEndpoint(a, 'webhook.deleted', ep);
}

/** A new signing secret, shown once; the old one stops at once. */
export async function rollSecret(a: Actor, id: unknown): Promise<{ endpoint: EndpointView; secret: string }> {
  const ep = await endpointOf(a, id);
  const secret = makeSecret();
  const updated = await WebhookEndpoint.findByIdAndUpdate(ep._id, { $set: { secretSealed: seal(secret, 'platform-tokens'), secretLast4: secret.slice(-4) } }, { new: true });
  logEndpoint(a, 'webhook.secret_rolled', ep);
  return { endpoint: endpointView(updated as IWebhookEndpoint), secret };
}

/** The test button: one `ping` delivery, one attempt, sent even while the endpoint is turned off. */
export async function sendTest(a: Actor, id: unknown): Promise<DeliveryView> {
  const ep = await endpointOf(a, id);
  const eventId = eventIdOf(`ping:${String(ep._id)}:${Date.now()}:${Math.random()}`);
  const payload = payloadOf(eventId, PING_EVENT, a.wsId, { message: 'A test event from Cue. Check the Cue-Signature header with your signing secret.', endpoint_id: String(ep._id) });
  const d = await WebhookDelivery.create({ endpointId: ep._id, workspaceId: a.wsId, eventId, eventType: PING_EVENT, payload, test: true, purgeAt: new Date(Date.now() + DELIVERY_KEEP_MS) });
  const { enqueueDelivery } = await import('../../queues/webhookQueue');
  await enqueueDelivery(String(d._id), true);
  return deliveryView(d);
}

/**
 * Resend (Stripe's "Resend" on a webhook event): the same delivery, so the
 * same event id and the same body, sent once more with a fresh signature.
 * Receivers that dedupe by event id see a repeat, never a new event. Works on
 * any delivery in the log, also to a turned-off endpoint (like a test send).
 */
export async function resendDelivery(a: Actor, endpointId: unknown, deliveryId: unknown): Promise<DeliveryView> {
  const ep = await endpointOf(a, endpointId);
  const d = typeof deliveryId === 'string' && mongoose.Types.ObjectId.isValid(deliveryId)
    ? await WebhookDelivery.findOne({ _id: deliveryId, endpointId: ep._id, workspaceId: a.wsId })
    : null;
  if (!d) throw new DeveloperError(404, 'That delivery was not found.');
  const { enqueueResend } = await import('../../queues/webhookQueue');
  if (!(await enqueueResend(String(d._id), d.attempts.length))) throw new DeveloperError(409, 'It is already being resent.', 'resend_pending');
  logger.info('Webhook delivery resent', { deliveryId: String(d._id), endpointId: String(ep._id) });
  return deliveryView(d);
}

export async function listDeliveries(a: Actor, id: unknown, limit = 50): Promise<DeliveryView[]> {
  const ep = await endpointOf(a, id);
  const rows = await WebhookDelivery.find({ endpointId: ep._id, workspaceId: a.wsId }).sort({ createdAt: -1 }).limit(limit).lean<Array<IWebhookDelivery & { _id: Id }>>();
  return rows.map(deliveryView);
}
