import type { ToolCreds } from './config';
import { postForm, standardGrant, tokenFailure, type AuthUrlInput, type ExchangeInput } from './oauth';
import { callApi, ok, refused } from './restCall';
import { asRecord, asString, ConnectorError, type Grant, type Http, type Target, type ToolProfile } from './types';

/**
 * Asana: authorization code + PKCE S256 with state, granular scopes
 * tasks:read tasks:write projects:read workspaces:read users:read (the app
 * must have them turned on in Asana's developer console). Access tokens last
 * an hour; the refresh token stays the same. Revoke: POST /-/oauth_revoke with
 * the refresh token.
 *
 * Idempotent create: each task Cue makes carries `external.gid = cue-<ref>`
 * (ref fixed per action row; Asana keeps it per app), and a retry whose
 * earlier attempt may have reached Asana reads `GET /tasks/external:<gid>`
 * first, which answers directly (no search delay).
 *
 * Targets: "My tasks" in a workspace (assigned to the person, no project), or
 * a project, at most 5 workspaces and 100 projects each.
 *
 * OWNER-CONFIRM (not run against Asana yet): the granular scope names, that
 * `external` is still writable by OAuth apps and readable as `external:<gid>`,
 * and that a taken external gid is refused with 400.
 */

export const ASANA_AUTH_URL = 'https://app.asana.com/-/oauth_authorize';
export const ASANA_TOKEN_URL = 'https://app.asana.com/-/oauth_token';
export const ASANA_REVOKE_URL = 'https://app.asana.com/-/oauth_revoke';
export const ASANA_API = 'https://app.asana.com/api/1.0';
export const ASANA_SCOPES = ['tasks:read', 'tasks:write', 'projects:read', 'workspaces:read', 'users:read'];
const MAX_WORKSPACES = 5;

export function asanaAuthUrl(x: AuthUrlInput): string {
  const q = new URLSearchParams({
    client_id: x.creds.clientId, redirect_uri: x.redirectUri, response_type: 'code', state: x.state, scope: ASANA_SCOPES.join(' '),
    code_challenge: x.challenge ?? '', code_challenge_method: 'S256',
  });
  return `${ASANA_AUTH_URL}?${q.toString()}`;
}

export async function asanaExchange(http: Http, x: ExchangeInput): Promise<Grant> {
  const r = await postForm(http, ASANA_TOKEN_URL, {
    grant_type: 'authorization_code', client_id: x.creds.clientId, client_secret: x.creds.clientSecret, redirect_uri: x.redirectUri, code: x.code, code_verifier: x.verifier ?? '',
  });
  if (r.status !== 200 || r.body.error) throw tokenFailure(r.status, r.body);
  return standardGrant(r.body, x.now ?? Date.now(), ASANA_SCOPES, 'Asana');
}

export async function asanaRefresh(http: Http, creds: ToolCreds, refreshToken: string, now = Date.now()): Promise<Grant> {
  const r = await postForm(http, ASANA_TOKEN_URL, { grant_type: 'refresh_token', client_id: creds.clientId, client_secret: creds.clientSecret, refresh_token: refreshToken });
  if (r.status !== 200 || r.body.error) throw tokenFailure(r.status, r.body);
  const g = standardGrant(r.body, now, ASANA_SCOPES, 'Asana');
  return { ...g, refreshToken: g.refreshToken ?? refreshToken };
}

export async function asanaRevoke(http: Http, creds: ToolCreds, token: string): Promise<boolean> {
  try {
    return (await postForm(http, ASANA_REVOKE_URL, { client_id: creds.clientId, client_secret: creds.clientSecret, token })).status === 200;
  } catch {
    return false;
  }
}

const said = (body: Record<string, unknown>): string => {
  const errs = Array.isArray(body.errors) ? body.errors : [];
  return asString(asRecord(errs[0]).message);
};

interface Me { gid: string; name: string; workspaces: Array<{ gid: string; name: string }> }

async function me(http: Http, token: string): Promise<Me> {
  const r = await callApi(http, 'Asana', `${ASANA_API}/users/me?opt_fields=name,workspaces.name`, { token });
  const d = asRecord(r.body.data);
  if (!ok(r.status) || !asString(d.gid)) throw refused('Asana', r.status, said(r.body));
  const ws = (Array.isArray(d.workspaces) ? d.workspaces : []).map(asRecord).map((w) => ({ gid: asString(w.gid), name: asString(w.name) || 'Asana' })).filter((w) => w.gid);
  return { gid: asString(d.gid), name: asString(d.name), workspaces: ws.slice(0, MAX_WORKSPACES) };
}

const myTasks = (w: { gid: string; name: string }): Target => ({ id: `ws:${w.gid}`, name: 'My tasks', group: w.name, meta: { workspaceId: w.gid } });

export async function asanaProfile(http: Http, g: Grant): Promise<ToolProfile> {
  const m = await me(http, g.accessToken);
  if (!m.workspaces.length) throw new ConnectorError('fatal', 'Asana did not show Cue a workspace. Try connecting again.');
  const t = myTasks(m.workspaces[0]);
  return { externalId: m.gid, accountName: `${m.name || 'You'} (${m.workspaces[0].name})`, target: { id: t.id, name: `${t.name} (${t.group})` }, meta: t.meta };
}

export async function asanaTargets(http: Http, token: string): Promise<Target[]> {
  const out: Target[] = [];
  for (const w of (await me(http, token)).workspaces) {
    out.push(myTasks(w));
    const r = await callApi(http, 'Asana', `${ASANA_API}/projects?workspace=${encodeURIComponent(w.gid)}&archived=false&limit=100&opt_fields=name`, { token });
    const list = ok(r.status) && Array.isArray(r.body.data) ? r.body.data : [];
    for (const p of list.map(asRecord)) if (asString(p.gid)) out.push({ id: `proj:${asString(p.gid)}`, name: asString(p.name) || 'Project', group: w.name, meta: { workspaceId: w.gid } });
  }
  return out;
}

export interface AsanaTask { gid: string; url: string; name: string }

const taskOf = (v: unknown): AsanaTask | null => {
  const d = asRecord(v);
  const gid = asString(d.gid);
  return gid ? { gid, url: asString(d.permalink_url) || `https://app.asana.com/0/0/${gid}`, name: asString(d.name) } : null;
};

const FIELDS = 'opt_fields=gid,name,permalink_url';

/** The task Cue made for one action, by its external id; null when Asana has none. */
export async function findExternal(http: Http, token: string, externalId: string): Promise<AsanaTask | null> {
  const r = await callApi(http, 'Asana', `${ASANA_API}/tasks/external:${encodeURIComponent(externalId)}?${FIELDS}`, { token });
  if (r.status === 404) return null;
  if (!ok(r.status)) throw refused('Asana', r.status, said(r.body));
  return taskOf(r.body.data);
}

export interface AsanaTaskInput { target: string; workspaceId: string; title: string; notes: string; dueOn?: string; externalId: string }

export async function createAsanaTask(http: Http, token: string, x: AsanaTaskInput): Promise<AsanaTask> {
  const where = x.target.startsWith('proj:') ? { projects: [x.target.slice(5)] } : { workspace: x.workspaceId, assignee: 'me' };
  const data = { name: x.title.slice(0, 250), notes: x.notes, ...where, ...(x.dueOn ? { due_on: x.dueOn } : {}), external: { gid: x.externalId, data: 'cue-meeting-action' } };
  const r = await callApi(http, 'Asana', `${ASANA_API}/tasks?${FIELDS}`, { token, method: 'POST', body: { data } });
  const made = ok(r.status) ? taskOf(r.body.data) : null;
  if (made) return made;
  // A refusal because the external id is taken means the task is already there.
  const there = r.status === 400 || r.status === 409 ? await findExternal(http, token, x.externalId) : null;
  if (there) return there;
  if (r.status === 402) throw new ConnectorError('fatal', 'Asana needs a paid plan for that. Pick another project.', 402);
  throw refused('Asana', r.status, said(r.body));
}
