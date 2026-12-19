import type { ToolCreds } from './config';
import { postJson, standardGrant, tokenFailure, type AuthUrlInput, type ExchangeInput } from './oauth';
import { callApi, ok, refused } from './restCall';
import { asRecord, asString, ConnectorError, type Grant, type Http, type Target, type ToolProfile } from './types';

/**
 * Jira Cloud through Atlassian OAuth 2.0 (3LO). Authorization code with state
 * (Atlassian's authorize page takes no PKCE), audience api.atlassian.com,
 * scopes read:jira-work write:jira-work read:me offline_access (a rotating
 * refresh token; access tokens last an hour). Calls go to
 * https://api.atlassian.com/ex/jira/<cloudId>/rest/api/3/... for each site the
 * person allowed (accessible-resources). Atlassian has no endpoint to revoke a
 * 3LO grant: disconnect forgets the tokens and the person removes Cue at
 * id.atlassian.com > Connected apps (Settings says so).
 *
 * Idempotent create: Jira takes no client-chosen issue id, so every issue Cue
 * makes carries the label `cue-<ref>` (ref fixed per action row). A retry
 * whose earlier attempt may have reached Jira searches for that label first
 * (runners.ts waits out Jira's short search delay before creating again).
 *
 * OWNER-CONFIRM (not run against Jira yet): scope names, the
 * /rest/api/3/search/jql endpoint, and the 400 `errors.duedate|labels` shape.
 */

export const ATLASSIAN_AUTH_URL = 'https://auth.atlassian.com/authorize';
export const ATLASSIAN_TOKEN_URL = 'https://auth.atlassian.com/oauth/token';
export const ATLASSIAN_RESOURCES_URL = 'https://api.atlassian.com/oauth/token/accessible-resources';
export const ATLASSIAN_ME_URL = 'https://api.atlassian.com/me';
export const JIRA_SCOPES = ['read:jira-work', 'write:jira-work', 'read:me', 'offline_access'];
const MAX_SITES = 5;

export const jiraBase = (siteId: string): string => `https://api.atlassian.com/ex/jira/${encodeURIComponent(siteId)}/rest/api/3`;

export function jiraAuthUrl(x: AuthUrlInput): string {
  const q = new URLSearchParams({
    audience: 'api.atlassian.com', client_id: x.creds.clientId, scope: JIRA_SCOPES.join(' '), redirect_uri: x.redirectUri,
    state: x.state, response_type: 'code', prompt: 'consent',
  });
  return `${ATLASSIAN_AUTH_URL}?${q.toString()}`;
}

export async function jiraExchange(http: Http, x: ExchangeInput): Promise<Grant> {
  const r = await postJson(http, ATLASSIAN_TOKEN_URL, { grant_type: 'authorization_code', client_id: x.creds.clientId, client_secret: x.creds.clientSecret, code: x.code, redirect_uri: x.redirectUri });
  if (r.status !== 200 || r.body.error) throw tokenFailure(r.status, r.body);
  return standardGrant(r.body, x.now ?? Date.now(), JIRA_SCOPES, 'Jira');
}

/** Atlassian rotates refresh tokens: the answer's new one replaces the old. */
export async function jiraRefresh(http: Http, creds: ToolCreds, refreshToken: string, now = Date.now()): Promise<Grant> {
  const r = await postJson(http, ATLASSIAN_TOKEN_URL, { grant_type: 'refresh_token', client_id: creds.clientId, client_secret: creds.clientSecret, refresh_token: refreshToken });
  if (r.status !== 200 || r.body.error) throw tokenFailure(r.status, r.body);
  const g = standardGrant(r.body, now, JIRA_SCOPES, 'Jira');
  return { ...g, refreshToken: g.refreshToken ?? refreshToken };
}

export interface JiraSite { id: string; url: string; name: string }

export async function jiraSites(http: Http, token: string): Promise<JiraSite[]> {
  const r = await callApi(http, 'Jira', ATLASSIAN_RESOURCES_URL, { token });
  if (!ok(r.status)) throw refused('Jira', r.status, '');
  return r.list.map((v) => {
    const s = asRecord(v);
    return { id: asString(s.id), url: asString(s.url).replace(/\/+$/, ''), name: asString(s.name) || 'Jira' };
  }).filter((s) => s.id && s.url.startsWith('https://')).slice(0, MAX_SITES);
}

function pickIssueType(types: unknown): string {
  const list = (Array.isArray(types) ? types : []).map(asRecord).filter((t) => t.subtask !== true);
  const task = list.find((t) => asString(t.name).toLowerCase() === 'task');
  return asString((task ?? list[0])?.id);
}

/** Projects the person can see on one site, each with the issue type Cue uses there (Task, else the first that is not a sub-task). */
export async function jiraProjects(http: Http, token: string, site: JiraSite): Promise<Target[]> {
  const r = await callApi(http, 'Jira', `${jiraBase(site.id)}/project/search?maxResults=50&expand=issueTypes&orderBy=name`, { token });
  if (!ok(r.status)) return [];
  const values = Array.isArray(r.body.values) ? r.body.values : [];
  return values.map(asRecord).map((p) => ({ p, type: pickIssueType(p.issueTypes) })).filter(({ p, type }) => asString(p.id) && type).map(({ p, type }) => ({
    id: `${site.id}/${asString(p.id)}`, name: `${asString(p.name)} (${asString(p.key)})`, group: site.name,
    meta: { siteId: site.id, siteUrl: site.url, issueTypeId: type },
  }));
}

export async function jiraTargets(http: Http, token: string): Promise<Target[]> {
  const out: Target[] = [];
  for (const site of await jiraSites(http, token)) out.push(...(await jiraProjects(http, token, site)));
  return out;
}

/** Who connected (Atlassian account) and the first project of the first site as the default target. */
export async function jiraProfile(http: Http, g: Grant): Promise<ToolProfile> {
  const me = await callApi(http, 'Jira', ATLASSIAN_ME_URL, { token: g.accessToken });
  const id = asString(me.body.account_id);
  if (!ok(me.status) || !id) throw new ConnectorError('fatal', 'Jira did not say who you are. Try connecting again.');
  const sites = await jiraSites(http, g.accessToken);
  if (!sites.length) throw new ConnectorError('fatal', 'No Jira site gave Cue access. Connect again and pick a site.');
  const first = (await jiraProjects(http, g.accessToken, sites[0]))[0];
  return {
    externalId: id, accountName: `${asString(me.body.name) || 'You'} (${sites[0].name})`,
    target: first ? { id: first.id, name: first.name } : undefined, meta: first?.meta ?? { siteId: sites[0].id, siteUrl: sites[0].url },
  };
}

export interface JiraIssue { id: string; key: string; url: string }

const issueOf = (v: unknown, siteUrl: string): JiraIssue | null => {
  const r = asRecord(v);
  const key = asString(r.key);
  return key ? { id: asString(r.id), key, url: `${siteUrl}/browse/${encodeURIComponent(key)}` } : null;
};

/** The issue Cue made for one action, by its label; null when there is none. */
export async function findByLabel(http: Http, token: string, siteId: string, siteUrl: string, label: string): Promise<JiraIssue | null> {
  const r = await callApi(http, 'Jira', `${jiraBase(siteId)}/search/jql`, { token, method: 'POST', body: { jql: `labels = "${label}"`, fields: ['summary'], maxResults: 1 } });
  if (!ok(r.status)) throw refused('Jira', r.status, jiraSaid(r.body));
  const issues = Array.isArray(r.body.issues) ? r.body.issues : [];
  return issueOf(issues[0], siteUrl);
}

function jiraSaid(body: Record<string, unknown>): string {
  const msgs = Array.isArray(body.errorMessages) ? body.errorMessages.filter((m): m is string => typeof m === 'string') : [];
  const fields = Object.entries(asRecord(body.errors)).map(([k, v]) => `${k}: ${asString(v)}`);
  return [...msgs, ...fields].join('; ');
}

export interface JiraIssueInput {
  siteId: string; siteUrl: string; projectId: string; issueTypeId: string; title: string;
  description: unknown; labels: string[]; dueDate?: string;
}

/** Creates the issue. A due date the project's screen refuses is dropped once; a refused label stops (it is the duplicate guard). */
export async function createJiraIssue(http: Http, token: string, x: JiraIssueInput): Promise<JiraIssue> {
  const fields: Record<string, unknown> = {
    project: { id: x.projectId }, issuetype: { id: x.issueTypeId }, summary: x.title.slice(0, 250), description: x.description, labels: x.labels,
    ...(x.dueDate ? { duedate: x.dueDate } : {}),
  };
  let r = await callApi(http, 'Jira', `${jiraBase(x.siteId)}/issue`, { token, method: 'POST', body: { fields } });
  if (r.status === 400 && asRecord(r.body.errors).duedate !== undefined) {
    delete fields.duedate;
    r = await callApi(http, 'Jira', `${jiraBase(x.siteId)}/issue`, { token, method: 'POST', body: { fields } });
  }
  if (r.status === 400 && asRecord(r.body.errors).labels !== undefined) {
    throw new ConnectorError('fatal', 'This Jira project does not take labels, which Cue needs to never make an issue twice. Add the Labels field to its create screen, or pick another project.', 400);
  }
  const made = ok(r.status) ? issueOf(r.body, x.siteUrl) : null;
  if (!made) throw refused('Jira', r.status, jiraSaid(r.body));
  return made;
}
