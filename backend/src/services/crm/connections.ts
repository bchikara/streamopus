import mongoose from 'mongoose';
import { CrmConnection, CrmOAuthState, type ICrmConnection } from '../../models/CrmConnection';
import { logger } from '../../utils/logger';
import { open, seal } from '../../utils/secretBox';
import { hashToken, makePkce, randomToken } from '../social/oauth';
import { needsRefresh } from '../connectors/oauth';
import { CRM_VENDORS, VENDOR_AUTH, VENDOR_NAME, type CrmVendor } from '../../utils/crmRules';
import { ADAPTERS, crmConfig, notSetUpMessage, redirectUri, vendorState, type CrmConfig, type VendorState } from './config';
import { fakeCrmHttp } from './stub/fakeCrm';
import { ConnectorError, type CrmGrant, type CrmLink, type Http } from './types';

/**
 * Each host's connected CRMs: connect (OAuth with state, PKCE where the
 * vendor takes it, and a cookie tying the return to the browser that started
 * it, like meeting tools; or an API key checked with the vendor), list,
 * a working token for a sync (refreshed when close to running out, once more
 * on a 401; a refused refresh marks the connection "reconnect"), and
 * disconnect (revoked at the vendor where it has a revoke, then deleted),
 * also on account deletion. Tokens and keys are sealed ('platform-tokens').
 */

type Id = mongoose.Types.ObjectId;
const oid = (v: string): Id => new mongoose.Types.ObjectId(v);
const STATE_TTL_MS = 10 * 60_000;
const RECONNECT = (v: CrmVendor) => `Cue no longer has access to ${VENDOR_NAME[v]}. Connect it again on the webinar's page.`;

const realHttp: Http = (url, init) => fetch(url, { ...init, redirect: 'error', signal: init?.signal ?? AbortSignal.timeout(30_000) });
/** fetch, or the in-process fake when CRM_STUB is on (never in production). */
export const crmHttp = (cfg: CrmConfig = crmConfig()): Http => (cfg.stub ? fakeCrmHttp() : realHttp);

export class VendorUnavailableError extends Error {
  constructor(public vendor: CrmVendor) { super(notSetUpMessage(vendor)); }
}

export interface VendorView {
  vendor: CrmVendor; name: string; auth: 'oauth' | 'api-key'; state: VendorState;
  connection: null | { accountName: string; status: 'connected' | 'reconnect'; lastError?: string; connectedAt: string };
}

export async function listVendors(userId: string, cfg: CrmConfig = crmConfig()): Promise<VendorView[]> {
  const rows = await CrmConnection.find({ userId: oid(userId) }).lean<Array<Pick<ICrmConnection, 'vendor' | 'accountName' | 'status' | 'lastError' | 'connectedAt'>>>();
  return CRM_VENDORS.map((vendor) => {
    const c = rows.find((r) => r.vendor === vendor);
    return {
      vendor, name: VENDOR_NAME[vendor], auth: VENDOR_AUTH[vendor], state: vendorState(cfg, vendor),
      connection: c ? { accountName: c.accountName, status: c.status, lastError: c.lastError, connectedAt: new Date(c.connectedAt).toISOString() } : null,
    };
  });
}

/** Only two places to come back to: one booking's registration page, or Settings. */
export function backPath(v: unknown): string {
  if (typeof v === 'string') {
    const m = /^webinar:([a-f0-9]{24})$/.exec(v);
    if (m) return `/dashboard/schedule/${m[1]}/registration`;
  }
  return '/dashboard/settings';
}

function readyOrThrow(cfg: CrmConfig, vendor: CrmVendor): void {
  if (vendorState(cfg, vendor) !== 'ready') throw new VendorUnavailableError(vendor);
}

export async function startConnect(userId: string, vendor: CrmVendor, requestBase: string, back: unknown, cfg: CrmConfig = crmConfig()): Promise<{ url: string; bind: string }> {
  readyOrThrow(cfg, vendor);
  const a = ADAPTERS[vendor];
  if (!a.authUrl) throw new ConnectorError('fatal', `${VENDOR_NAME[vendor]} connects with an API key.`, 400);
  const state = randomToken();
  const bind = randomToken();
  const pkce = a.pkce ? makePkce() : null;
  const uri = redirectUri(cfg, vendor, requestBase);
  await CrmOAuthState.create({
    stateHash: hashToken(state), bindHash: hashToken(bind), vendor, userId: oid(userId), back: backPath(back),
    verifierSealed: pkce ? seal(pkce.verifier, 'platform-tokens') : undefined, redirectUri: uri, expiresAt: new Date(Date.now() + STATE_TTL_MS),
  });
  const url = cfg.stub
    ? `${requestBase.replace(/\/+$/, '')}/api/crm/stub/authorize/${vendor}?${new URLSearchParams({ redirect_uri: uri, state }).toString()}`
    : a.authUrl({ creds: cfg.creds[vendor], redirectUri: uri, state, challenge: pkce?.challenge, loginUrl: cfg.loginUrl });
  return { url, bind };
}

async function save(userId: Id, vendor: CrmVendor, g: CrmGrant): Promise<void> {
  const set: Record<string, unknown> = {
    externalId: g.externalId, accountName: g.accountName.slice(0, 200), status: 'connected', connectedAt: new Date(), accessSealed: seal(g.accessToken, 'platform-tokens'),
  };
  const unset: Record<string, 1> = { lastError: 1 };
  if (g.refreshToken) set.refreshSealed = seal(g.refreshToken, 'platform-tokens'); else unset.refreshSealed = 1;
  if (g.expiresAt) set.expiresAt = g.expiresAt; else unset.expiresAt = 1;
  if (g.apiBase) set.apiBase = g.apiBase; else unset.apiBase = 1;
  await CrmConnection.findOneAndUpdate({ userId, vendor }, { $set: set, $unset: unset }, { upsert: true, setDefaultsOnInsert: true });
}

export interface CallbackQuery { code?: string; state?: string; error?: string }
export type CallbackResult = { ok: true; back: string; name: string } | { ok: false; back: string; message: string };

/** The vendor sent the person back: check state and the browser, swap the code, save the connection. */
export async function finishConnect(vendor: CrmVendor, q: CallbackQuery, bindCookie: string | undefined, cfg: CrmConfig = crmConfig(), http: Http = crmHttp(cfg)): Promise<CallbackResult> {
  const name = VENDOR_NAME[vendor];
  const fallback = backPath(undefined);
  if (!q.state) return { ok: false, back: fallback, message: `${name} did not send Cue back the right way. Try connecting again.` };
  const st = await CrmOAuthState.findOneAndDelete({ stateHash: hashToken(q.state), vendor });
  if (!st || st.expiresAt.getTime() < Date.now()) return { ok: false, back: fallback, message: 'That connect link ran out. Try connecting again.' };
  const back = st.back;
  if (!bindCookie || hashToken(bindCookie) !== st.bindHash) return { ok: false, back, message: 'Finish connecting in the same browser you started in.' };
  if (q.error) return { ok: false, back, message: q.error === 'access_denied' ? `${name} was not connected: access was not allowed.` : `${name} was not connected. Try again.` };
  if (!q.code) return { ok: false, back, message: `${name} did not send a sign-in code. Try connecting again.` };
  try {
    readyOrThrow(cfg, vendor);
    const exchange = ADAPTERS[vendor].exchange;
    if (!exchange) throw new ConnectorError('fatal', `${name} connects with an API key.`);
    const verifier = st.verifierSealed ? open(st.verifierSealed, 'platform-tokens') : undefined;
    const g = await exchange(http, { creds: cfg.creds[vendor], code: q.code, redirectUri: st.redirectUri, verifier, loginUrl: cfg.loginUrl });
    await save(st.userId, vendor, g);
    return { ok: true, back, name: g.accountName };
  } catch (error) {
    logger.warn('CRM connect failed', { vendor, error: (error as Error).message });
    return { ok: false, back, message: error instanceof ConnectorError || error instanceof VendorUnavailableError ? error.message : `${name} was not connected. Try again.` };
  }
}

/** API-key vendors (Mailchimp): the key is checked with the vendor before it is saved. */
export async function connectWithKey(userId: string, vendor: CrmVendor, key: unknown, cfg: CrmConfig = crmConfig(), http: Http = crmHttp(cfg)): Promise<string> {
  readyOrThrow(cfg, vendor);
  const connectKey = ADAPTERS[vendor].connectKey;
  if (!connectKey) throw new ConnectorError('fatal', `${VENDOR_NAME[vendor]} connects by signing in.`, 400);
  if (typeof key !== 'string' || key.length > 100) throw new ConnectorError('fatal', 'Paste the API key.', 400);
  const g = await connectKey(http, key);
  await save(oid(userId), vendor, g);
  return g.accountName;
}

export type SealedCrm = ICrmConnection & { _id: Id };

export async function crmConnectionOf(userId: string | Id, vendor: CrmVendor): Promise<SealedCrm | null> {
  return (await CrmConnection.findOne({ userId: new mongoose.Types.ObjectId(String(userId)), vendor }).select('+accessSealed +refreshSealed')) as SealedCrm | null;
}

/** Marks the connection lost once; true when this call made the change (so only one notice goes out). */
export async function markLost(c: SealedCrm, message: string): Promise<boolean> {
  const r = await CrmConnection.updateOne({ _id: c._id, status: 'connected' }, { $set: { status: 'reconnect', lastError: message } });
  return r.modifiedCount === 1;
}

async function linkOf(c: SealedCrm, http: Http, cfg: CrmConfig, force: boolean, now: number): Promise<CrmLink> {
  if (c.status === 'reconnect') throw new ConnectorError('reconnect', c.lastError || RECONNECT(c.vendor));
  const access = open(c.accessSealed, 'platform-tokens');
  if (!force && !needsRefresh(c.expiresAt, now)) return { token: access, apiBase: c.apiBase };
  const refresh = ADAPTERS[c.vendor].refresh;
  if (!refresh || !c.refreshSealed) {
    if (!force) return { token: access, apiBase: c.apiBase };
    throw new ConnectorError('reconnect', RECONNECT(c.vendor));
  }
  const g = await refresh(http, cfg.creds[c.vendor], open(c.refreshSealed, 'platform-tokens'), cfg.loginUrl, now).catch((e: unknown) => {
    if (e instanceof ConnectorError && e.kind === 'reconnect') throw new ConnectorError('reconnect', RECONNECT(c.vendor));
    throw e;
  });
  const set: Record<string, unknown> = { accessSealed: seal(g.accessToken, 'platform-tokens'), ...(g.refreshToken ? { refreshSealed: seal(g.refreshToken, 'platform-tokens') } : {}), ...(g.expiresAt ? { expiresAt: g.expiresAt } : {}), ...(g.apiBase ? { apiBase: g.apiBase } : {}) };
  Object.assign(c, set);
  await CrmConnection.updateOne({ _id: c._id }, { $set: set });
  return { token: g.accessToken, apiBase: g.apiBase ?? c.apiBase };
}

/** Runs a vendor call with a working token; a 401 refreshes once and runs again; a second 401 means connect again. */
export async function withCrm<T>(c: SealedCrm, run: (link: CrmLink) => Promise<T>, cfg: CrmConfig = crmConfig(), http: Http = crmHttp(cfg), now = Date.now()): Promise<T> {
  try {
    return await run(await linkOf(c, http, cfg, false, now));
  } catch (error) {
    if (!(error instanceof ConnectorError) || error.kind !== 'auth') throw error;
    try {
      return await run(await linkOf(c, http, cfg, true, now));
    } catch (again) {
      if (again instanceof ConnectorError && again.kind === 'auth') throw new ConnectorError('reconnect', RECONNECT(c.vendor));
      throw again;
    }
  }
}

export async function disconnect(userId: string, vendor: CrmVendor, cfg: CrmConfig = crmConfig(), http: Http = crmHttp(cfg)): Promise<boolean> {
  const c = await crmConnectionOf(userId, vendor);
  if (!c) return false;
  await revokeAndRemove(c, cfg, http);
  return true;
}

async function revokeAndRemove(c: SealedCrm, cfg: CrmConfig, http: Http): Promise<void> {
  const revoke = ADAPTERS[c.vendor].revoke;
  if (revoke) {
    let token = '';
    try { token = open(c.refreshSealed ?? c.accessSealed, 'platform-tokens'); } catch { token = ''; }
    if (token && !(await revoke(http, cfg.creds[c.vendor], token, cfg.loginUrl))) logger.warn('CRM did not confirm the revoke', { vendor: c.vendor });
  }
  await CrmConnection.deleteOne({ _id: c._id });
}

/** Account deletion: every CRM this person connected is revoked and removed. */
export async function revokeAllCrmOf(userId: string, cfg: CrmConfig = crmConfig(), http: Http = crmHttp(cfg)): Promise<number> {
  const rows = (await CrmConnection.find({ userId: oid(userId) }).select('+accessSealed +refreshSealed')) as SealedCrm[];
  for (const c of rows) await revokeAndRemove(c, cfg, http).catch((e: Error) => logger.warn('CRM revoke on account deletion failed', { error: e.message }));
  await CrmOAuthState.deleteMany({ userId: oid(userId) });
  return rows.length;
}
