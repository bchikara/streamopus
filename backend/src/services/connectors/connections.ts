import mongoose from 'mongoose';
import { Connection, ConnectionOAuthState, type IConnection } from '../../models/Connection';
import { logger } from '../../utils/logger';
import { open, seal } from '../../utils/secretBox';
import { hashToken, makePkce, randomToken } from '../social/oauth';
import { CONNECTOR_TOOLS, TOOLS, type ConnectorTool } from './catalogue';
import { connectorConfig, credsOf, notBuiltMessage, notSetUpMessage, redirectUri, toolState, type ConnectorConfig, type ToolState } from './config';
import { linearProfile, linearTeams, type LinearTeam } from './linearApi';
import { authUrl, exchangeCode, needsRefresh, refreshLinear, revokeGrant, usesPkce, type OAuthTool } from './oauth';
import { logAgent } from './audit';
import { ConnectorError, RECONNECT_MESSAGE, type Grant, type Http, type ToolProfile } from './types';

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
  connection: null | { accountName: string; status: 'connected' | 'reconnect'; lastError?: string; target?: { id: string; name: string }; autopilot: boolean; connectedAt: string };
}

type ConnLean = Pick<IConnection, 'tool' | 'accountName' | 'status' | 'lastError' | 'target' | 'autopilot' | 'connectedAt'>;

export async function listTools(userId: string, cfg: ConnectorConfig = connectorConfig()): Promise<ToolView[]> {
  const rows = await Connection.find({ userId: oid(userId) }).lean<ConnLean[]>();
  return CONNECTOR_TOOLS.map((tool) => {
    const c = rows.find((r) => r.tool === tool);
    return {
      tool, name: TOOLS[tool].name, does: TOOLS[tool].does, targetLabel: TOOLS[tool].target, state: toolState(cfg, tool),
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

function readyOrThrow(cfg: ConnectorConfig, tool: ConnectorTool): asserts tool is OAuthTool {
  const st = toolState(cfg, tool);
  if (st !== 'ready') throw new ToolUnavailableError(tool, st);
}

export async function startConnect(userId: string, tool: ConnectorTool, requestBase: string, back: unknown, cfg: ConnectorConfig = connectorConfig()): Promise<{ url: string; bind: string }> {
  readyOrThrow(cfg, tool);
  const state = randomToken();
  const bind = randomToken();
  const pkce = usesPkce(tool) ? makePkce() : null;
  const uri = redirectUri(cfg, tool, requestBase);
  await ConnectionOAuthState.create({
    stateHash: hashToken(state), bindHash: hashToken(bind), tool, userId: oid(userId), back: backPath(back),
    verifierSealed: pkce ? seal(pkce.verifier, 'platform-tokens') : undefined, redirectUri: uri, expiresAt: new Date(Date.now() + STATE_TTL_MS),
  });
  return { url: authUrl(tool, { creds: credsOf(cfg, tool), redirectUri: uri, state, challenge: pkce?.challenge }), bind };
}

function profileFromGrant(tool: OAuthTool, g: Grant, http: Http): Promise<ToolProfile> {
  if (tool === 'linear') return linearProfile(http, g.accessToken);
  const team = g.team ?? { id: '', name: 'Slack' };
  return Promise.resolve({ externalId: team.id || 'slack', accountName: team.name, target: g.webhook ? { id: g.webhook.channelId, name: g.webhook.channel } : undefined, meta: { teamId: team.id } });
}

async function saveConnection(userId: Id, tool: OAuthTool, g: Grant, p: ToolProfile): Promise<void> {
  const set: Record<string, unknown> = {
    externalId: p.externalId, accountName: p.accountName, scopes: g.scopes, status: 'connected', connectedAt: new Date(),
    accessSealed: seal(g.accessToken, 'platform-tokens'), target: p.target, meta: p.meta,
  };
  const unset: Record<string, 1> = { lastError: 1 };
  if (g.refreshToken) set.refreshSealed = seal(g.refreshToken, 'platform-tokens'); else unset.refreshSealed = 1;
  if (g.expiresAt) set.expiresAt = g.expiresAt; else unset.expiresAt = 1;
  if (g.webhook) set.webhookSealed = seal(g.webhook.url, 'platform-tokens'); else unset.webhookSealed = 1;
  await Connection.findOneAndUpdate({ userId, tool }, { $set: set, $unset: unset }, { upsert: true, setDefaultsOnInsert: true });
}

export interface CallbackQuery { code?: string; state?: string; error?: string }
export type CallbackResult = { ok: true; back: string; name: string } | { ok: false; back: string; message: string };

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
    const grant = await exchangeCode(http, tool, { creds: credsOf(cfg, tool), code: q.code, redirectUri: st.redirectUri, verifier });
    const profile = await profileFromGrant(tool, grant, http);
    await saveConnection(st.userId, tool, grant, profile);
    void logAgent({ userId: st.userId, tool, event: 'connected', detail: profile.accountName });
    return { ok: true, back, name: profile.accountName };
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
  if (c.tool !== 'linear' || !c.refreshSealed) {
    if (!force && c.expiresAt && c.expiresAt.getTime() > now) return open(c.accessSealed, 'platform-tokens');
    await markLost(c, RECONNECT_MESSAGE);
    throw new ConnectorError('reconnect', RECONNECT_MESSAGE);
  }
  try {
    const g = await refreshLinear(http, credsOf(cfg, 'linear'), open(c.refreshSealed, 'platform-tokens'), now);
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

/** Linear teams to pick from (Settings). */
export async function teamsFor(userId: string, http: Http = fetchHttp): Promise<LinearTeam[]> {
  const c = await connectionWithSecrets(userId, 'linear');
  if (!c) throw new ConnectorError('fatal', 'Linear is not connected.', 404);
  return withToken(c, http, (t) => linearTeams(http, t));
}

/** Changes where Linear issues go (must be one of the person's teams) or autopilot. */
export async function updateConnection(userId: string, tool: ConnectorTool, patch: { teamId?: unknown; autopilot?: unknown }, http: Http = fetchHttp): Promise<boolean> {
  const set: Record<string, unknown> = {};
  if (patch.autopilot !== undefined) {
    if (typeof patch.autopilot !== 'boolean') throw new ConnectorError('fatal', 'autopilot must be true or false', 400);
    set.autopilot = patch.autopilot;
  }
  if (patch.teamId !== undefined) {
    if (tool !== 'linear' || typeof patch.teamId !== 'string') throw new ConnectorError('fatal', 'Only Linear has a team to pick', 400);
    const team = (await teamsFor(userId, http)).find((t) => t.id === patch.teamId);
    if (!team) throw new ConnectorError('fatal', 'Pick one of your Linear teams', 400);
    set.target = { id: team.id, name: team.name };
  }
  if (!Object.keys(set).length) throw new ConnectorError('fatal', 'Nothing to change', 400);
  return (await Connection.updateOne({ userId: oid(userId), tool }, { $set: set })).matchedCount > 0;
}

async function revokeAndRemove(c: SealedConnection, http: Http): Promise<void> {
  if (c.tool === 'linear' || c.tool === 'slack') {
    let token = '';
    try { token = open(c.refreshSealed ?? c.accessSealed, 'platform-tokens'); } catch { token = ''; }
    if (token && !(await revokeGrant(http, c.tool, token))) logger.warn('Tool did not confirm the revoke', { tool: c.tool });
  }
  await Connection.deleteOne({ _id: c._id });
}

export async function disconnect(userId: string, tool: ConnectorTool, http: Http = fetchHttp): Promise<boolean> {
  const c = await connectionWithSecrets(userId, tool);
  if (!c) return false;
  await revokeAndRemove(c, http);
  void logAgent({ userId, tool, event: 'disconnected', detail: c.accountName });
  return true;
}

/** Account deletion: every tool this person connected is revoked and removed. */
export async function revokeAllConnectionsOf(userId: string, http: Http = fetchHttp): Promise<number> {
  const rows = (await Connection.find({ userId: oid(userId) }).select('+accessSealed +refreshSealed +webhookSealed')) as SealedConnection[];
  for (const c of rows) await revokeAndRemove(c, http).catch((e: Error) => logger.warn('Revoke on account deletion failed', { error: e.message }));
  await ConnectionOAuthState.deleteMany({ userId: oid(userId) });
  return rows.length;
}
