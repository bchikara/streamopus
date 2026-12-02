import { api } from '@/lib/api';
import type { DeliveryView, EndpointView, KeyView } from './view';

/** Settings > Developer: REST /api/developer (backend controllers/developerController.ts). */

/** Why the server wants the person to confirm who they are (backend utils/sudoRules.ts). */
export type SudoReason = 'password-needed' | 'password' | 'recent-sign-in';

export type Result<T> = { ok: true; value: T } | { ok: false; message: string; code?: string; reauth?: SudoReason };
type Reply = { success?: boolean; message?: string; code?: string; status?: number; reauth?: unknown } & Record<string, unknown>;

const REASONS: readonly string[] = ['password-needed', 'password', 'recent-sign-in'];

function wrap<T>(r: Reply, pick: (r: Reply) => T | undefined, fallback: string): Result<T> {
  const v = r.success ? pick(r) : undefined;
  if (v !== undefined) return { ok: true, value: v };
  const reauth = r.status === 403 && typeof r.reauth === 'string' && REASONS.includes(r.reauth) ? (r.reauth as SudoReason) : undefined;
  return { ok: false, message: r.status === 0 ? 'Cue could not be reached. Check your connection.' : r.message || fallback, code: r.code, ...(reauth ? { reauth } : {}) };
}

/** The password goes only with a request that mints a secret, and only when the person typed one. */
const withPassword = <B extends object>(body: B, password?: string): B & { password?: string } => (password ? { ...body, password } : body);

export interface KeyList {
  workspace: { id: string; name: string }; role: string; canWorkspaceKeys: boolean; canWrite: boolean;
  keys: KeyView[]; scopes: string[]; expiryDays: number[]; defaultExpiryDays: number;
}

export async function getKeys(): Promise<Result<KeyList>> {
  const r = (await api.get('/api/developer/keys')) as unknown as Reply;
  return wrap(r, (x) => (Array.isArray(x.keys) ? (x as unknown as KeyList) : undefined), 'Could not load your API keys.');
}

export interface NewKey { name: string; kind: 'personal' | 'workspace'; scopes: string[]; expiresInDays: number | 'never' }

export async function createKey(body: NewKey, password?: string): Promise<Result<{ key: KeyView; secret: string }>> {
  const r = (await api.post('/api/developer/keys', withPassword(body, password))) as unknown as Reply;
  return wrap(r, (x) => (typeof x.secret === 'string' && x.key ? { key: x.key as KeyView, secret: x.secret } : undefined), 'The key was not made. Try again.');
}

export async function rollKey(id: string, password?: string): Promise<Result<{ key: KeyView; secret: string }>> {
  const r = (await api.post(`/api/developer/keys/${id}/roll`, withPassword({}, password))) as unknown as Reply;
  return wrap(r, (x) => (typeof x.secret === 'string' && x.key ? { key: x.key as KeyView, secret: x.secret } : undefined), 'The key was not rolled. Try again.');
}

export async function revokeKey(id: string): Promise<Result<true>> {
  const r = (await api.delete(`/api/developer/keys/${id}`)) as unknown as Reply;
  return wrap(r, () => true, 'The key was not revoked. Try again.');
}

export interface Hooks { canManage: boolean; events: string[]; endpoints: EndpointView[] }

export async function getWebhooks(): Promise<Result<Hooks>> {
  const r = (await api.get('/api/developer/webhooks')) as unknown as Reply;
  return wrap(r, (x) => (Array.isArray(x.endpoints) ? (x as unknown as Hooks) : undefined), 'Could not load webhooks.');
}

export async function addEndpoint(body: { url: string; events: string[]; description: string }, password?: string): Promise<Result<{ endpoint: EndpointView; secret: string }>> {
  const r = (await api.post('/api/developer/webhooks', withPassword(body, password))) as unknown as Reply;
  return wrap(r, (x) => (typeof x.secret === 'string' && x.endpoint ? { endpoint: x.endpoint as EndpointView, secret: x.secret } : undefined), 'The endpoint was not added. Try again.');
}

export async function patchEndpoint(id: string, body: Partial<{ url: string; events: string[]; description: string; enabled: boolean }>): Promise<Result<EndpointView>> {
  const r = (await api.patch(`/api/developer/webhooks/${id}`, body)) as unknown as Reply;
  return wrap(r, (x) => (x.endpoint ? (x.endpoint as EndpointView) : undefined), 'That did not save. Try again.');
}

export async function deleteEndpoint(id: string): Promise<Result<true>> {
  const r = (await api.delete(`/api/developer/webhooks/${id}`)) as unknown as Reply;
  return wrap(r, () => true, 'The endpoint was not removed. Try again.');
}

export async function rollEndpointSecret(id: string, password?: string): Promise<Result<{ endpoint: EndpointView; secret: string }>> {
  const r = (await api.post(`/api/developer/webhooks/${id}/roll-secret`, withPassword({}, password))) as unknown as Reply;
  return wrap(r, (x) => (typeof x.secret === 'string' && x.endpoint ? { endpoint: x.endpoint as EndpointView, secret: x.secret } : undefined), 'No new secret was made. Try again.');
}

export async function sendTestEvent(id: string): Promise<Result<DeliveryView>> {
  const r = (await api.post(`/api/developer/webhooks/${id}/test`)) as unknown as Reply;
  return wrap(r, (x) => (x.delivery ? (x.delivery as DeliveryView) : undefined), 'The test event was not sent. Try again.');
}

export async function resendDelivery(endpointId: string, deliveryId: string): Promise<Result<DeliveryView>> {
  const r = (await api.post(`/api/developer/webhooks/${endpointId}/deliveries/${deliveryId}/resend`)) as unknown as Reply;
  return wrap(r, (x) => (x.delivery ? (x.delivery as DeliveryView) : undefined), 'The event was not resent. Try again.');
}

export async function getDeliveries(id: string): Promise<Result<DeliveryView[]>> {
  const r = (await api.get(`/api/developer/webhooks/${id}/deliveries`)) as unknown as Reply;
  return wrap(r, (x) => (Array.isArray(x.deliveries) ? (x.deliveries as DeliveryView[]) : undefined), 'Could not load deliveries.');
}
