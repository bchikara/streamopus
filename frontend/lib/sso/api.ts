import { api } from '@/lib/api';
import type { Result, SudoReason } from '@/lib/developer/api';

/**
 * Workspace single sign-on (backend controllers/ssoController.ts): Settings >
 * Single sign-on, the "Sign in with SSO" page and the provider's return page.
 * Answers reuse Settings > Developer's Result shape so the same in-place
 * "confirm it's you" prompt (sudo) works here.
 */

export type SsoProvider = 'okta' | 'entra' | 'google' | 'oidc';
export type SsoRole = 'admin' | 'editor' | 'viewer';
export type MfaPolicy = 'ask' | 'trust-idp';

export interface SsoDomain { id: string; domain: string; verified: boolean; verifiedAt: string | null; checkedAt: string | null; requireSso: boolean; txt: { name: string; value: string } }
export interface SsoConnection { provider: SsoProvider; issuer: string; clientId: string; hasSecret: boolean; defaultRole: SsoRole; mfaPolicy: MfaPolicy; enabled: boolean; testedAt: string | null; updatedAt: string }
export interface SsoState { canEdit: boolean; redirectUri: string; connection: SsoConnection | null; domains: SsoDomain[]; fakeIssuer: string | null }

export interface ConnectionInput { provider: SsoProvider; issuer: string; clientId: string; clientSecret: string; defaultRole: SsoRole; mfaPolicy: MfaPolicy }

type Reply = { success?: boolean; message?: string; code?: string; status?: number; reauth?: unknown } & Record<string, unknown>;
const REASONS: readonly string[] = ['password-needed', 'password', 'recent-sign-in'];

function wrap<T>(r: Reply, pick: (r: Reply) => T | undefined, fallback: string): Result<T> {
  const v = r.success ? pick(r) : undefined;
  if (v !== undefined) return { ok: true, value: v };
  const reauth = r.status === 403 && typeof r.reauth === 'string' && REASONS.includes(r.reauth) ? (r.reauth as SudoReason) : undefined;
  return { ok: false, message: r.status === 0 ? 'Cue could not be reached. Check your connection.' : r.message || fallback, code: r.code, ...(reauth ? { reauth } : {}) };
}

const state = (r: Reply): SsoState | undefined => (r.sso && typeof r.sso === 'object' ? (r.sso as SsoState) : undefined);
const base = (ws: string) => `/api/workspaces/${encodeURIComponent(ws)}/sso`;
const withPassword = <B extends object>(body: B, password?: string): B & { password?: string } => (password ? { ...body, password } : body);

export const getSso = async (ws: string): Promise<Result<SsoState>> => wrap((await api.get(base(ws))) as unknown as Reply, state, 'Could not load single sign-on.');

export async function saveConnection(ws: string, body: ConnectionInput, password?: string): Promise<Result<SsoState>> {
  const { clientSecret, ...rest } = body;
  return wrap((await api.put(base(ws), withPassword(clientSecret ? body : rest, password))) as unknown as Reply, state, 'The connection was not saved. Try again.');
}

export const removeConnection = async (ws: string, password?: string): Promise<Result<SsoState>> =>
  wrap((await api.delete(base(ws), withPassword({}, password))) as unknown as Reply, state, 'Single sign-on was not removed. Try again.');

export const setEnabled = async (ws: string, on: boolean, password?: string): Promise<Result<SsoState>> =>
  wrap((await api.post(`${base(ws)}/enabled`, withPassword({ on }, password))) as unknown as Reply, state, 'Single sign-on was not switched. Try again.');

export const addDomain = async (ws: string, domain: string, password?: string): Promise<Result<SsoState>> =>
  wrap((await api.post(`${base(ws)}/domains`, withPassword({ domain }, password))) as unknown as Reply, state, 'The domain was not added. Try again.');

export const verifyDomain = async (ws: string, id: string, password?: string): Promise<Result<SsoState>> =>
  wrap((await api.post(`${base(ws)}/domains/${id}/verify`, withPassword({}, password))) as unknown as Reply, state, 'The domain could not be checked. Try again.');

export const removeDomain = async (ws: string, id: string, password?: string): Promise<Result<SsoState>> =>
  wrap((await api.delete(`${base(ws)}/domains/${id}`, withPassword({}, password))) as unknown as Reply, state, 'The domain was not removed. Try again.');

export const setRequired = async (ws: string, id: string, requireSso: boolean, password?: string): Promise<Result<SsoState>> =>
  wrap((await api.patch(`${base(ws)}/domains/${id}`, withPassword({ requireSso }, password))) as unknown as Reply, state, 'The rule was not changed. Try again.');

/** Marks the next provider return as the owner's test, so it comes back to Settings instead of signing in. */
export const TEST_FLAG = 'cue:sso-test';

export async function startTest(ws: string): Promise<Result<string>> {
  const r = wrap((await api.post(`${base(ws)}/test`)) as unknown as Reply, (x) => (typeof x.url === 'string' ? x.url : undefined), 'The test could not start. Try again.');
  if (r.ok) { try { sessionStorage.setItem(TEST_FLAG, ws); } catch { /* private mode: the result still shows after the return */ } }
  return r;
}

export async function startSignIn(email: string, redirect: string | null): Promise<Result<string>> {
  return wrap((await api.post('/api/auth/sso/start', { email, ...(redirect ? { redirect } : {}) })) as unknown as Reply, (x) => (typeof x.url === 'string' ? x.url : undefined), 'Single sign-on could not start. Try again.');
}

export type CallbackResult = { kind: 'test'; email: string } | { kind: 'signed-in'; redirect: string | null } | { kind: 'two-step' } | { kind: 'failed'; message: string };

export const PROVIDER_LABEL: Record<SsoProvider, string> = { okta: 'Okta', entra: 'Microsoft Entra ID', google: 'Google Workspace', oidc: 'Other (OpenID Connect)' };
export const ROLE_LABEL: Record<SsoRole, string> = { admin: 'Admin', editor: 'Editor', viewer: 'Viewer' };
