import type { ToolCreds } from './config';
import { asNumber, asRecord, asString, ConnectorError, jsonOf, RECONNECT_MESSAGE, type Grant, type Http } from './types';

/**
 * OAuth for connected tools, as plain REST calls through an injected `Http`.
 *
 * Linear: authorization code + PKCE S256, scopes read,write (issueCreate needs
 * write), prompt=consent so a reconnect can pick another workspace. Access
 * tokens may expire; a refresh token comes back and is used under 5 minutes
 * left. Revoke: POST /oauth/revoke with the token.
 *
 * Slack (OAuth v2): authorization code with state, scope incoming-webhook
 * only. The person picks one channel on Slack's own page; Slack hands back a
 * webhook address for it, which is all Cue ever posts to (it cannot read the
 * workspace). Revoke: auth.revoke with the bot token.
 */

export type OAuthTool = 'linear' | 'slack';

export const LINEAR_AUTH_URL = 'https://linear.app/oauth/authorize';
export const LINEAR_TOKEN_URL = 'https://api.linear.app/oauth/token';
export const LINEAR_REVOKE_URL = 'https://api.linear.app/oauth/revoke';
export const SLACK_AUTH_URL = 'https://slack.com/oauth/v2/authorize';
export const SLACK_TOKEN_URL = 'https://slack.com/api/oauth.v2.access';
export const SLACK_REVOKE_URL = 'https://slack.com/api/auth.revoke';

export const SCOPES: Record<OAuthTool, string[]> = { linear: ['read', 'write'], slack: ['incoming-webhook'] };

export const usesPkce = (tool: OAuthTool): boolean => tool === 'linear';

export interface AuthUrlInput { creds: ToolCreds; redirectUri: string; state: string; challenge?: string }

export function authUrl(tool: OAuthTool, x: AuthUrlInput): string {
  if (tool === 'linear') {
    const q = new URLSearchParams({
      client_id: x.creds.clientId, redirect_uri: x.redirectUri, response_type: 'code', scope: SCOPES.linear.join(','),
      state: x.state, prompt: 'consent', code_challenge: x.challenge ?? '', code_challenge_method: 'S256',
    });
    return `${LINEAR_AUTH_URL}?${q.toString()}`;
  }
  const q = new URLSearchParams({ client_id: x.creds.clientId, scope: SCOPES.slack.join(','), redirect_uri: x.redirectUri, state: x.state });
  return `${SLACK_AUTH_URL}?${q.toString()}`;
}

const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

export interface Answer { status: number; body: Record<string, unknown> }

async function send(http: Http, url: string, init: RequestInit): Promise<Answer> {
  let res: Response;
  try {
    res = await http(url, init);
  } catch {
    throw new ConnectorError('transient', 'The tool did not answer. Try again in a moment.');
  }
  return { status: res.status, body: asRecord(await jsonOf(res)) };
}

/** A form POST (OAuth token, revoke), optionally with a Bearer token. */
export function postForm(http: Http, url: string, form: Record<string, string>, bearer?: string): Promise<Answer> {
  return send(http, url, { method: 'POST', headers: { ...FORM, ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, body: new URLSearchParams(form).toString() });
}

/** A JSON POST (Atlassian and Notion token endpoints), optionally with HTTP Basic client credentials. */
export function postJson(http: Http, url: string, body: Record<string, unknown>, basic?: ToolCreds): Promise<Answer> {
  const auth = basic ? { authorization: `Basic ${Buffer.from(`${basic.clientId}:${basic.clientSecret}`).toString('base64')}` } : {};
  return send(http, url, { method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body: JSON.stringify(body) });
}

export function scopesOf(v: unknown, fallback: string[]): string[] {
  if (Array.isArray(v)) return v.filter((s): s is string => typeof s === 'string');
  const s = asString(v);
  return s ? s.split(/[ ,]+/).filter(Boolean) : fallback;
}

/** A refused token call: a dead grant means connect again; 5xx and no answer are worth retrying. */
export function tokenFailure(status: number, body: Record<string, unknown>): ConnectorError {
  const code = asString(body.error);
  if (code === 'invalid_grant' || code === 'invalid_token' || code === 'invalid_refresh_token' || code === 'token_revoked' || status === 401) {
    return new ConnectorError('reconnect', RECONNECT_MESSAGE, status);
  }
  if (status >= 500 || status === 429 || status === 0) return new ConnectorError('transient', 'The tool did not answer. Try again in a moment.', status);
  const said = asString(body.error_description) || code;
  return new ConnectorError('fatal', said ? `The tool refused: ${said}` : 'The tool refused the sign-in.', status);
}

/** An OAuth 2.0 token answer: access token, optional refresh token and expiry, scopes. */
export function standardGrant(body: Record<string, unknown>, now: number, fallbackScopes: string[], name: string): Grant {
  const access = asString(body.access_token);
  if (!access) throw new ConnectorError('fatal', `${name} did not hand over access. Try connecting again.`);
  const expiresIn = asNumber(body.expires_in);
  return {
    accessToken: access, refreshToken: asString(body.refresh_token) || undefined,
    expiresAt: expiresIn ? new Date(now + expiresIn * 1000) : undefined, scopes: scopesOf(body.scope, fallbackScopes),
  };
}

const linearGrant = (body: Record<string, unknown>, now: number): Grant => standardGrant(body, now, SCOPES.linear, 'Linear');

function slackGrant(body: Record<string, unknown>): Grant {
  const access = asString(body.access_token);
  const hook = asRecord(body.incoming_webhook);
  const team = asRecord(body.team);
  const url = asString(hook.url);
  if (!access || !url.startsWith('https://hooks.slack.com/')) throw new ConnectorError('fatal', 'Slack did not hand over a channel. Try connecting again and pick a channel.');
  return {
    accessToken: access, scopes: scopesOf(body.scope, SCOPES.slack),
    webhook: { url, channelId: asString(hook.channel_id), channel: asString(hook.channel) || 'a channel' },
    team: { id: asString(team.id), name: asString(team.name) || 'Slack' },
  };
}

export interface ExchangeInput { creds: ToolCreds; code: string; redirectUri: string; verifier?: string; now?: number }

export async function exchangeCode(http: Http, tool: OAuthTool, x: ExchangeInput): Promise<Grant> {
  if (tool === 'linear') {
    const r = await postForm(http, LINEAR_TOKEN_URL, {
      code: x.code, redirect_uri: x.redirectUri, client_id: x.creds.clientId, client_secret: x.creds.clientSecret,
      grant_type: 'authorization_code', code_verifier: x.verifier ?? '',
    });
    if (r.status !== 200 || r.body.error) throw tokenFailure(r.status, r.body);
    return linearGrant(r.body, x.now ?? Date.now());
  }
  const r = await postForm(http, SLACK_TOKEN_URL, { code: x.code, client_id: x.creds.clientId, client_secret: x.creds.clientSecret, redirect_uri: x.redirectUri });
  // Slack answers 200 with ok:false on a refusal.
  if (r.status !== 200 || r.body.ok !== true) throw tokenFailure(r.status === 200 ? 400 : r.status, { error: r.body.error });
  return slackGrant(r.body);
}

/** Linear only (Slack webhooks do not expire): a new access token from the refresh token. */
export async function refreshLinear(http: Http, creds: ToolCreds, refreshToken: string, now = Date.now()): Promise<Grant> {
  const r = await postForm(http, LINEAR_TOKEN_URL, { refresh_token: refreshToken, client_id: creds.clientId, client_secret: creds.clientSecret, grant_type: 'refresh_token' });
  if (r.status !== 200 || r.body.error) throw tokenFailure(r.status, r.body);
  const g = linearGrant(r.body, now);
  return { ...g, refreshToken: g.refreshToken ?? refreshToken };
}

/** Tells the tool to forget Cue's access. Best effort: false when it did not confirm. */
export async function revokeGrant(http: Http, tool: OAuthTool, token: string): Promise<boolean> {
  try {
    if (tool === 'linear') return (await postForm(http, LINEAR_REVOKE_URL, { token }, token)).status === 200;
    const r = await postForm(http, SLACK_REVOKE_URL, {}, token);
    return r.status === 200 && r.body.ok === true;
  } catch {
    return false;
  }
}

export const needsRefresh = (expiresAt: Date | undefined, now = Date.now()): boolean => Boolean(expiresAt) && (expiresAt as Date).getTime() - now < 5 * 60_000;
