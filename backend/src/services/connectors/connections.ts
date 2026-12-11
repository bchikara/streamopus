import mongoose from 'mongoose';
import { Connection, ConnectionOAuthState, type IConnection } from '../../models/Connection';
import { logger } from '../../utils/logger';
import { open, seal } from '../../utils/secretBox';
import { hashToken, makePkce, randomToken } from '../social/oauth';
import { CONNECTOR_TOOLS, TOOLS, type ConnectorTool } from './catalogue';
import { connectorConfig, credsOf, notBuiltMessage, notSetUpMessage, redirectUri, toolState, type ConnectorConfig, type ToolState } from './config';
import { needsRefresh } from './oauth';
import { PROVIDERS, type StoredTokens } from './providers';
import { logAgent } from './audit';
import { ConnectorError, RECONNECT_MESSAGE, type Grant, type Http, type Target, type ToolProfile } from './types';

/**
 * Each person's connected tools: connect (state + PKCE + a cookie tying the
 * return to the browser that started it, as publishing does), list, pick the
 * target, autopilot on/off, a working token for a run (refreshed when close
 * to running out; a refused refresh marks the connection "reconnect"), and
 * disconnect (revoked at the tool, then deleted), also on account deletion.
 */

type Id = mongoose.Types.ObjectId;
const oid = (v: string): Id => new mongoose.Types.ObjectId(v);
const STATE_TTL_MS = 10 * 60_000;

export const fetchHttp: Http = (url, init) => fetch(url, { ...init, signal: init?.signal ?? AbortSignal.timeout(30_000) });

export class ToolUnavailableError extends Error {
  constructor(public tool: ConnectorTool, public state: Exclude<ToolState, 'ready'>) { super(state === 'not-built' ? notBuiltMessage(tool) : notSetUpMessage(tool)); }
}

export interface ToolView {
  tool: ConnectorTool; name: string; does: string; targetLabel: string; state: ToolState;
  /** The person picks the target in Settings; autopilot may be turned on; disconnect also revokes at the tool. */
  picker: boolean; canAutopilot: boolean; revokes: boolean;
  connection: null | { accountName: string; status: 'connected' | 'reconnect'; lastError?: string; target?: { id: string; name: string }; autopilot: boolean; connectedAt: string };
}

type ConnLean = Pick<IConnection, 'tool' | 'accountName' | 'status' | 'lastError' | 'target' | 'autopilot' | 'connectedAt'>;

export async function listTools(userId: string, cfg: ConnectorConfig = connectorConfig()): Promise<ToolView[]> {
  const rows = await Connection.find({ userId: oid(userId) }).lean<ConnLean[]>();
  return CONNECTOR_TOOLS.map((tool) => {
    const c = rows.find((r) => r.tool === tool);
    return {
      tool, name: TOOLS[tool].name, does: TOOLS[tool].does, targetLabel: TOOLS[tool].target, state: toolState(cfg, tool),
      picker: TOOLS[tool].picker, canAutopilot: TOOLS[tool].autopilot, revokes: Boolean(PROVIDERS[tool].revoke),
      connection: c ? { accountName: c.accountName, status: c.status, lastError: c.lastError, target: c.target, autopilot: c.autopilot, connectedAt: c.connectedAt.toISOString() } : null,
    };
  });
}

/** Only two places to come back to: Settings, or one meeting's page. */
export function backPath(v: unknown): string {
  if (typeof v === 'string') {
    const m = /^meeting:([a-f0-9]{24})$/.exec(v);
    if (m) return `/dashboard/library/meeting/${m[1]}`;
  }
  return '/dashboard/settings?s=tools';
}

function readyOrThrow(cfg: ConnectorConfig, tool: ConnectorTool): void {
  const st = toolState(cfg, tool);
  if (st !== 'ready') throw new ToolUnavailableError(tool, st);
}

export async function startConnect(userId: string, tool: ConnectorTool, requestBase: string, back: unknown, cfg: ConnectorConfig = connectorConfig()): Promise<{ url: string; bind: string }> {
  readyOrThrow(cfg, tool);
  const state = randomToken();
  const bind = randomToken();
  const pkce = PROVIDERS[tool].pkce ? makePkce() : null;
  const uri = redirectUri(cfg, tool, requestBase);
  await ConnectionOAuthState.create({
    stateHash: hashToken(state), bindHash: hashToken(bind), tool, userId: oid(userId), back: backPath(back),
    verifierSealed: pkce ? seal(pkce.verifier, 'platform-tokens') : undefined, redirectUri: uri, expiresAt: new Date(Date.now() + STATE_TTL_MS),
  });
  return { url: PROVIDERS[tool].authUrl({ creds: credsOf(cfg, tool), redirectUri: uri, state, challenge: pkce?.challenge }), bind };
}

async function saveConnection(userId: Id, tool: ConnectorTool, g: Grant, p: ToolProfile): Promise<void> {
  const set: Record<string, unknown> = {
    externalId: p.externalId, accountName: p.accountName, scopes: g.scopes, status: 'connected', connectedAt: new Date(),
    accessSealed: seal(g.accessToken, 'platform-tokens'),
  };
  const unset: Record<string, 1> = { lastError: 1 };
  if (p.target) set.target = p.target; else unset.target = 1;
  if (p.meta) set.meta = p.meta; else unset.meta = 1;
  if (g.refreshToken) set.refreshSealed = seal(g.refreshToken, 'platform-tokens'); else unset.refreshSealed = 1;
  if (g.expiresAt) set.expiresAt = g.expiresAt; else unset.expiresAt = 1;
  if (g.webhook) set.webhookSealed = seal(g.webhook.url, 'platform-tokens'); else unset.webhookSealed = 1;
  await Connection.findOneAndUpdate({ userId, tool }, { $set: set, $unset: unset }, { upsert: true, setDefaultsOnInsert: true });
}

export interface CallbackQuery { code?: string; state?: string; error?: string }
export type CallbackResult = { ok: true; back: string; name: string; userId?: string } | { ok: false; back: string; message: string };

/** The tool sent the person back: check state and the browser, swap the code, save the connection. */
export async function finishConnect(tool: ConnectorTool, q: CallbackQuery, bindCookie: string | undefined, http: Http = fetchHttp, cfg: ConnectorConfig = connectorConfig()): Promise<CallbackResult> {
  const name = TOOLS[tool].name;
  const fallback = backPath(undefined);
  if (!q.state) return { ok: false, back: fallback, message: `${name} did not send Cue back the right way. Try connecting again.` };
  const st = await ConnectionOAuthState.findOneAndDelete({ stateHash: hashToken(q.state), tool });
  if (!st || st.expiresAt.getTime() < Date.now()) return { ok: false, back: fallback, message: 'That connect link ran out. Try connecting again.' };
  const back = st.back;
  if (!bindCookie || hashToken(bindCookie) !== st.bindHash) return { ok: false, back, message: 'Finish connecting in the same browser you started in.' };
  if (q.error) return { ok: false, back, message: q.error === 'access_denied' ? `${name} was not connected: access was not allowed.` : `${name} was not connected. Try again.` };
  if (!q.code) return { ok: false, back, message: `${name} did not send a sign-in code. Try connecting again.` };
  try {
    readyOrThrow(cfg, tool);
    const verifier = st.verifierSealed ? open(st.verifierSealed, 'platform-tokens') : undefined;
    const grant = await PROVIDERS[tool].exchange(http, { creds: credsOf(cfg, tool), code: q.code, redirectUri: st.redirectUri, verifier });
    const profile = await PROVIDERS[tool].profile(http, grant);
    await saveConnection(st.userId, tool, grant, profile);
    void logAgent({ userId: st.userId, tool, event: 'connected', detail: profile.accountName });
    return { ok: true, back, name: profile.accountName, userId: String(st.userId) };
  } catch (error) {
    logger.warn('Tool connect failed', { tool, error: (error as Error).message });
    return { ok: false, back, message: error instanceof ConnectorError || error instanceof ToolUnavailableError ? error.message : `${name} was not connected. Try again.` };
  }
}

export type SealedConnection = IConnection & { _id: Id };

export async function connectionWithSecrets(userId: string, tool: ConnectorTool): Promise<SealedConnection | null> {
  return (await Connection.findOne({ userId: oid(userId), tool }).select('+accessSealed +refreshSealed +webhookSealed')) as SealedConnection | null;
}

async function markLost(c: SealedConnection, message: string): Promise<void> {
  await Connection.updateOne({ _id: c._id }, { $set: { status: 'reconnect', lastError: message } });
  void logAgent({ userId: c.userId, tool: c.tool, event: 'lost-access', detail: message });
}

/** A working access token, refreshed first when it is about to run out (or `force`). */
export async function tokenOf(c: SealedConnection, http: Http, cfg: ConnectorConfig = connectorConfig(), force = false, now = Date.now()): Promise<string> {
  if (c.status === 'reconnect') throw new ConnectorError('reconnect', c.lastError || RECONNECT_MESSAGE);
  if (!force && !needsRefresh(c.expiresAt, now)) return open(c.accessSealed, 'platform-tokens');
  const refresh = PROVIDERS[c.tool].refresh;
  if (!refresh || !c.refreshSealed) {
    if (!force && c.expiresAt && c.expiresAt.getTime() > now) return open(c.accessSealed, 'platform-tokens');
    await markLost(c, RECONNECT_MESSAGE);
    throw new ConnectorError('reconnect', RECONNECT_MESSAGE);
  }
  try {
    const g = await refresh(http, credsOf(cfg, c.tool), open(c.refreshSealed, 'platform-tokens'), now);
    const set = { accessSealed: seal(g.accessToken, 'platform-tokens'), refreshSealed: seal(g.refreshToken ?? '', 'platform-tokens'), ...(g.expiresAt ? { expiresAt: g.expiresAt } : {}) };
    Object.assign(c, set);
    await Connection.updateOne({ _id: c._id }, { $set: set });
    return g.accessToken;
  } catch (error) {
    if (error instanceof ConnectorError && error.kind === 'reconnect') await markLost(c, error.message);
    throw error;
  }
}

/** Runs a tool call with a working token; when the tool says the token stopped working, refreshes once and runs again. */
export async function withToken<T>(c: SealedConnection, http: Http, run: (token: string) => Promise<T>, cfg: ConnectorConfig = connectorConfig()): Promise<T> {
  try {
    return await run(await tokenOf(c, http, cfg));
  } catch (error) {
    if (!(error instanceof ConnectorError) || error.kind !== 'auth') throw error;
    try {
      return await run(await tokenOf(c, http, cfg, true));
    } catch (again) {
      if (again instanceof ConnectorError && again.kind === 'auth') { await markLost(c, RECONNECT_MESSAGE); throw new ConnectorError('reconnect', RECONNECT_MESSAGE); }
      throw again;
    }
  }
}

/** Where actions can land for this person in one tool (Settings picker). */
export async function targetsFor(userId: string, tool: ConnectorTool, http: Http = fetchHttp, cfg: ConnectorConfig = connectorConfig()): Promise<Target[]> {
  const list = PROVIDERS[tool].targets;
  if (!list || !TOOLS[tool].picker) throw new ConnectorError('fatal', `${TOOLS[tool].name} has nothing to pick here.`, 400);
  const c = await connectionWithSecrets(userId, tool);
  if (!c) throw new ConnectorError('fatal', `${TOOLS[tool].name} is not connected.`, 404);
  return withToken(c, http, (t) => list(http, t), cfg);
}

/** Linear teams (the older route, kept for the Settings screen of earlier builds). */
export async function teamsFor(userId: string, http: Http = fetchHttp): Promise<Target[]> {
  return targetsFor(userId, 'linear', http);
}

export interface ConnectionPatch { targetId?: unknown; teamId?: unknown; autopilot?: unknown }

/** Changes where actions land (must be one the tool lists for the person) or autopilot (only where the tool allows it). */
export async function updateConnection(userId: string, tool: ConnectorTool, patch: ConnectionPatch, http: Http = fetchHttp, cfg: ConnectorConfig = connectorConfig()): Promise<boolean> {
  const set: Record<string, unknown> = {};
  if (patch.autopilot !== undefined) {
    if (typeof patch.autopilot !== 'boolean') throw new ConnectorError('fatal', 'autopilot must be true or false', 400);
    if (patch.autopilot && !TOOLS[tool].autopilot) throw new ConnectorError('fatal', `${TOOLS[tool].name} always waits for your approval.`, 400);
    set.autopilot = patch.autopilot;
  }
  const wanted = patch.targetId ?? patch.teamId;
  if (wanted !== undefined) {
    if (typeof wanted !== 'string' || !TOOLS[tool].picker) throw new ConnectorError('fatal', `${TOOLS[tool].name} has nothing to pick here.`, 400);
    const target = (await targetsFor(userId, tool, http, cfg)).find((t) => t.id === wanted);
    if (!target) throw new ConnectorError('fatal', `Pick one of the ${TOOLS[tool].target.toLowerCase()}s ${TOOLS[tool].name} lists for you`, 400);
    set.target = { id: target.id, name: target.group ? `${target.name} (${target.group})` : target.name };
    for (const [k, v] of Object.entries(target.meta ?? {})) set[`meta.${k}`] = v;
  }
  if (!Object.keys(set).length) throw new ConnectorError('fatal', 'Nothing to change', 400);
  return (await Connection.updateOne({ userId: oid(userId), tool }, { $set: set })).matchedCount > 0;
}

function tokensOf(c: SealedConnection): StoredTokens | null {
  try {
    return { access: open(c.accessSealed, 'platform-tokens'), ...(c.refreshSealed ? { refresh: open(c.refreshSealed, 'platform-tokens') } : {}) };
  } catch {
    return null;
  }
}

async function revokeAndRemove(c: SealedConnection, http: Http, cfg: ConnectorConfig): Promise<void> {
  const revoke = PROVIDERS[c.tool].revoke;
  const tokens = revoke ? tokensOf(c) : null;
  if (revoke && tokens && !(await revoke(http, credsOf(cfg, c.tool), tokens))) logger.warn('Tool did not confirm the revoke', { tool: c.tool });
  await Connection.deleteOne({ _id: c._id });
}

export async function disconnect(userId: string, tool: ConnectorTool, http: Http = fetchHttp, cfg: ConnectorConfig = connectorConfig()): Promise<boolean> {
  const c = await connectionWithSecrets(userId, tool);
  if (!c) return false;
  await revokeAndRemove(c, http, cfg);
  void logAgent({ userId, tool, event: 'disconnected', detail: c.accountName });
  return true;
}

/** Account deletion: every tool this person connected is revoked and removed. */
export async function revokeAllConnectionsOf(userId: string, http: Http = fetchHttp, cfg: ConnectorConfig = connectorConfig()): Promise<number> {
  const rows = (await Connection.find({ userId: oid(userId) }).select('+accessSealed +refreshSealed +webhookSealed')) as SealedConnection[];
  for (const c of rows) await revokeAndRemove(c, http, cfg).catch((e: Error) => logger.warn('Revoke on account deletion failed', { error: e.message }));
  await ConnectionOAuthState.deleteMany({ userId: oid(userId) });
  return rows.length;
}
