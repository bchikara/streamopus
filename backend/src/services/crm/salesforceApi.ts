import { callApi, ok, refused } from '../connectors/restCall';
import { postForm, tokenFailure } from '../connectors/oauth';
import { asRecord, asString, ConnectorError, LIVE_LINE, type CrmAdapter, type CrmGrant, type CrmLink, type Http } from './types';
import type { CrmContact } from '../../utils/crmRules';

/**
 * Salesforce (connected app, OAuth 2.0 web server flow with PKCE), scopes
 * `api refresh_token`. The token answer names the org's own API host
 * (instance_url); it is kept only when it is an https Salesforce host
 * (`isSalesforceHost`), so a token answer can never point Cue's later calls
 * somewhere else. Access tokens have no fixed lifetime: a 401 refreshes once.
 * Disconnect revokes the refresh token.
 *
 * Registrants become Leads (LeadSource "Webinar"): an earlier contact id is
 * updated first; else an open Lead with the same email is found (SOQL, the
 * email escaped) and updated; else one is created. So a retry after a lost
 * answer finds the Lead it made instead of making a second one. The status
 * line goes in Description unless the host mapped a question there.
 * Docs: help.salesforce.com "OAuth 2.0 Web Server Flow", developer.salesforce.com
 * REST API sObject and query resources. OWNER-CONFIRM: not yet run against a real org.
 */

export const SF_API_VERSION = 'v60.0';
export const SF_SCOPES = ['api', 'refresh_token'];

/** https://<name>.my.salesforce.com, a sandbox's *.sandbox.my.salesforce.com, or a classic *.salesforce.com / *.force.com host. */
export function isSalesforceHost(raw: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  return u.protocol === 'https:' && !u.port && !u.username && (u.pathname === '/' || u.pathname === '')
    && /^[a-z0-9-]+(\.[a-z0-9-]+)*\.(salesforce\.com|force\.com)$/i.test(u.hostname);
}

function grantOf(body: Record<string, unknown>, fallbackRefresh?: string): Omit<CrmGrant, 'externalId' | 'accountName'> {
  const access = asString(body.access_token);
  const base = asString(body.instance_url).replace(/\/+$/, '');
  if (!access) throw new ConnectorError('fatal', 'Salesforce did not hand over access. Try connecting again.');
  if (!isSalesforceHost(base)) throw new ConnectorError('fatal', 'Salesforce sent back an address Cue does not recognise. Try connecting again.');
  return { accessToken: access, refreshToken: asString(body.refresh_token) || fallbackRefresh, apiBase: base };
}

/** The org and user ids from the identity URL Salesforce returns (…/id/<orgId>/<userId>); never fetched. */
function idOf(body: Record<string, unknown>): string {
  const m = /\/id\/([A-Za-z0-9]{15,18})\/([A-Za-z0-9]{15,18})$/.exec(asString(body.id));
  return m ? m[1] : 'salesforce';
}

export const soqlQuote = (v: string): string => `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

function leadBody(c: CrmContact): Record<string, string> {
  const status = LIVE_LINE(c);
  return {
    LeadSource: 'Webinar', Company: '[not provided]', ...c.fields,
    Email: c.email, FirstName: c.first, LastName: c.last || c.email.split('@')[0],
    Description: c.fields.Description ? `${c.fields.Description}\n\n${status}` : status,
  };
}

async function findLead(http: Http, link: CrmLink, email: string): Promise<string> {
  const q = `SELECT Id FROM Lead WHERE Email = ${soqlQuote(email)} AND IsConverted = false ORDER BY CreatedDate ASC LIMIT 1`;
  const r = await callApi(http, 'Salesforce', `${link.apiBase}/services/data/${SF_API_VERSION}/query?q=${encodeURIComponent(q)}`, { token: link.token });
  if (!ok(r.status)) throw refused('Salesforce', r.status, saidOf(r));
  const rows = Array.isArray(r.body.records) ? r.body.records : [];
  return asString(asRecord(rows[0]).Id);
}

function saidOf(r: { body: Record<string, unknown>; list: unknown[] }): string {
  return asString(asRecord(r.list[0]).message) || asString(r.body.message);
}

async function patchLead(http: Http, link: CrmLink, id: string, c: CrmContact): Promise<boolean> {
  const r = await callApi(http, 'Salesforce', `${link.apiBase}/services/data/${SF_API_VERSION}/sobjects/Lead/${encodeURIComponent(id)}`, { method: 'PATCH', token: link.token, body: leadBody(c) });
  if (r.status === 404) return false;
  if (!ok(r.status)) throw refused('Salesforce', r.status, saidOf(r));
  return true;
}

export const salesforce: CrmAdapter = {
  vendor: 'salesforce', auth: 'oauth', pkce: true,
  authUrl: (x) => `${x.loginUrl}/services/oauth2/authorize?${new URLSearchParams({
    response_type: 'code', client_id: x.creds.clientId, redirect_uri: x.redirectUri, state: x.state, scope: SF_SCOPES.join(' '),
    code_challenge: x.challenge ?? '', code_challenge_method: 'S256',
  }).toString()}`,
  async exchange(http, x) {
    const r = await postForm(http, `${x.loginUrl}/services/oauth2/token`, {
      grant_type: 'authorization_code', code: x.code, client_id: x.creds.clientId, client_secret: x.creds.clientSecret, redirect_uri: x.redirectUri, code_verifier: x.verifier ?? '',
    });
    if (r.status !== 200) throw tokenFailure(r.status, r.body);
    const g = grantOf(r.body);
    return { ...g, externalId: idOf(r.body), accountName: new URL(g.apiBase as string).hostname.split('.')[0] };
  },
  async refresh(http, creds, refreshToken, loginUrl) {
    const r = await postForm(http, `${loginUrl}/services/oauth2/token`, { grant_type: 'refresh_token', client_id: creds.clientId, client_secret: creds.clientSecret, refresh_token: refreshToken });
    if (r.status !== 200) throw tokenFailure(r.status, r.body);
    return grantOf(r.body, refreshToken);
  },
  async revoke(http, _creds, token, loginUrl) {
    try { return (await postForm(http, `${loginUrl}/services/oauth2/revoke`, { token })).status === 200; } catch { return false; }
  },
  async upsert(http, link, x) {
    if (!link.apiBase || !isSalesforceHost(link.apiBase)) throw new ConnectorError('reconnect', 'Connect Salesforce again.');
    if (x.externalId && (await patchLead(http, link, x.externalId, x.contact))) return { externalId: x.externalId };
    const found = await findLead(http, link, x.contact.email);
    if (found && (await patchLead(http, link, found, x.contact))) return { externalId: found };
    const r = await callApi(http, 'Salesforce', `${link.apiBase}/services/data/${SF_API_VERSION}/sobjects/Lead`, { method: 'POST', token: link.token, body: leadBody(x.contact) });
    if (!ok(r.status)) throw refused('Salesforce', r.status, saidOf(r));
    const id = asString(r.body.id);
    if (!id) throw new ConnectorError('transient', 'Salesforce did not say which Lead it saved. Trying again.');
    return { externalId: id };
  },
};
