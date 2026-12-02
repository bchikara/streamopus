import { WebhookDelivery, WebhookEndpoint, type DeliveryStatus, type IDeliveryAttempt } from '../../models/Webhook';
import { open } from '../../utils/secretBox';
import { clipResponse, delivered, retryWaitMs, shouldDisable, SIGNATURE_HEADER, signatureHeader } from '../../utils/webhookRules';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { recordActivity } from '../activity';
import { endpointLogName } from '../../utils/activityRules';
import { noticeEndpointDisabled } from './disabledNotice';
import { DeliveryRefused, postSigned, strictPolicy, type DeliverPolicy } from './deliver';

/**
 * One attempt of one delivery (the queue runs it; queues/webhookQueue.ts).
 * Signs the stored body with a fresh timestamp, sends it, writes the attempt
 * to the log, and keeps the endpoint's health: a success clears its failing
 * clock, three days of failures turn it off. Returns 'retry' when the queue
 * should try again later, else the final state.
 */

export type AttemptOutcome = 'succeeded' | 'retry' | 'failed' | 'skipped';

export interface AttemptDeps { policy: DeliverPolicy; now: () => number }

export const liveDeps = (): AttemptDeps => ({ policy: strictPolicy(env.WEBHOOK_ALLOW_PRIVATE), now: Date.now });

interface Sent { status: number | null; text?: string; error?: string; durationMs: number }

async function send(url: string, body: string, secret: string, deliveryId: string, deps: AttemptDeps): Promise<Sent> {
  const started = deps.now();
  const headers = { [SIGNATURE_HEADER]: signatureHeader(body, secret, Math.floor(started / 1000)), 'Cue-Delivery': deliveryId };
  try {
    const a = await postSigned(url, body, headers, deps.policy);
    return { status: a.status, text: a.text, durationMs: deps.now() - started };
  } catch (e) {
    return { status: null, error: e instanceof DeliveryRefused || e instanceof Error ? e.message : 'Cue could not connect to the endpoint.', durationMs: deps.now() - started };
  }
}

async function noteEndpoint(endpointId: unknown, ok: boolean, status: number | null, now: number): Promise<void> {
  if (ok) {
    await WebhookEndpoint.updateOne({ _id: endpointId }, { $set: { failingSince: null, lastDeliveryAt: new Date(now), lastStatus: status } });
    return;
  }
  const ep = await WebhookEndpoint.findOneAndUpdate({ _id: endpointId, failingSince: null }, { $set: { failingSince: new Date(now) } }, { new: true })
    ?? await WebhookEndpoint.findById(endpointId);
  await WebhookEndpoint.updateOne({ _id: endpointId }, { $set: { lastDeliveryAt: new Date(now), lastStatus: status } });
  if (ep?.enabled && shouldDisable(ep.failingSince, now)) await turnOff(endpointId);
}

/** Turns a failing endpoint off; only the call that actually switched it logs it and tells the owners (attempts run in parallel). */
async function turnOff(endpointId: unknown): Promise<void> {
  const off = await WebhookEndpoint.findOneAndUpdate(
    { _id: endpointId, enabled: true },
    { $set: { enabled: false, disabledReason: 'Turned off after 3 days of failed deliveries. Fix the endpoint, then turn it back on.' } },
    { new: true },
  );
  if (!off) return;
  logger.warn('Webhook endpoint turned off after repeated failures', { endpointId: String(endpointId) });
  void recordActivity({
    actorId: null, actorName: 'Cue', action: 'webhook.disabled', target: { kind: 'webhook', id: off._id, name: endpointLogName(off.url) },
    where: { workspaceId: off.workspaceId }, detail: 'after 3 days of failed deliveries',
  });  void noticeEndpointDisabled(off);
}

/**
 * `attemptNo` counts from 1; `last` says the queue will not try again after this one.
 * `manual` is the Resend button (Stripe's "Resend" on an event): the same
 * stored body and event id, signed afresh, sent once whatever the row's state
 * (a delivered, failed or still retrying event, a turned-off endpoint). It
 * adds an attempt to the log and never starts a retry chain; an automatic
 * chain still waiting goes on unless this one delivered. Same SSRF rules.
 */
export async function attemptDelivery(deliveryId: string, attemptNo: number, last: boolean, deps: AttemptDeps = liveDeps(), manual = false): Promise<AttemptOutcome> {
  const d = await WebhookDelivery.findById(deliveryId);
  if (!d || (!manual && (d.status === 'succeeded' || d.status === 'failed'))) return 'skipped';
  const ep = await WebhookEndpoint.findById(d.endpointId).select('+secretSealed');
  if (!ep || String(ep.workspaceId) !== String(d.workspaceId) || (!ep.enabled && !d.test && !manual)) {
    if (manual) return 'skipped';
    await WebhookDelivery.updateOne({ _id: d._id }, { $set: { status: 'failed', nextAttemptAt: null, lastResponse: ep ? 'The endpoint is turned off.' : 'The endpoint was removed.' } });
    return 'failed';
  }
  const r = await send(ep.url, d.payload, open(ep.secretSealed, 'platform-tokens'), deliveryId, deps);
  const ok = r.status !== null && delivered(r.status);
  const attempt: IDeliveryAttempt = { at: new Date(deps.now()), status: r.status, durationMs: r.durationMs, ...(r.error ? { error: r.error } : {}), ...(manual ? { manual: true } : {}) };
  const status = statusAfter(d.status, ok, manual, last || d.test);
  const next = manual ? (status === 'retrying' ? d.nextAttemptAt ?? null : null) : status === 'retrying' ? new Date(deps.now() + retryWaitMs(attemptNo, env.WEBHOOK_BACKOFF_SCALE)) : null;
  await WebhookDelivery.updateOne({ _id: d._id }, {
    $push: { attempts: attempt }, $set: { status, nextAttemptAt: next, lastResponse: clipResponse(r.text ?? r.error ?? '') },
  });
  if (!d.test && (!manual || ok)) await noteEndpoint(ep._id, ok, r.status, deps.now());
  if (ok) return 'succeeded';
  return status === 'retrying' && !manual ? 'retry' : 'failed';
}

/**
 * The row's state after an attempt. Automatic: delivered, retrying, or failed
 * on the last try. Manual: delivered on success; on a failure the row keeps
 * a waiting automatic chain ('retrying') or stays as it was.
 */
export function statusAfter(prev: DeliveryStatus, ok: boolean, manual: boolean, finalTry: boolean): DeliveryStatus {
  if (ok) return 'succeeded';
  if (manual) return prev === 'pending' || prev === 'retrying' ? prev : prev === 'succeeded' ? 'succeeded' : 'failed';
  return finalTry ? 'failed' : 'retrying';
}
