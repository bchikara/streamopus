import { callApi, ok, refused } from '../connectors/restCall';
import { postForm, standardGrant, tokenFailure } from '../connectors/oauth';
import { asRecord, asString, ConnectorError, LIVE_LINE, type CrmAdapter, type CrmGrant, type Http } from './types';
import type { CrmContact } from '../../utils/crmRules';

/**
 * HubSpot (public app, OAuth 2.0 authorization code with state). Scopes:
 * crm.objects.contacts.read/write (contacts), crm.schemas.contacts.write (the
 * four Cue webinar properties, made once per portal). Access tokens last 30
 * minutes and are refreshed with the refresh token; disconnect deletes the
 * refresh token at HubSpot.
 *
 * A contact is upserted by email (`/crm/v3/objects/contacts/batch/upsert`,
 * idProperty email), so the same registrant sent twice stays one contact.
 * Status, webinar name and minutes go in Cue's own contact properties
 * (cue_webinar_*); mapped answers go in the standard properties the host
 * picked (utils/crmRules.ts CRM_FIELDS.hubspot).
 * Docs: developers.hubspot.com/docs/api/oauth-quickstart-guide,
 * /docs/api/crm/contacts (batch upsert), /docs/api/crm/properties.
 * OWNER-CONFIRM: not yet run against a real portal.
 */

export const HUBSPOT_AUTH_URL = 'https://app.hubspot.com/oauth/authorize';
export const HUBSPOT_API = 'https://api.hubapi.com';
export const HUBSPOT_SCOPES = ['crm.objects.contacts.read', 'crm.objects.contacts.write', 'crm.schemas.contacts.write'];

const PROPS: Array<{ name: string; label: string; type: 'string' | 'number'; fieldType: 'text' | 'number' }> = [
  { name: 'cue_webinar_status', label: 'Cue webinar status', type: 'string', fieldType: 'text' },
  { name: 'cue_webinar_name', label: 'Cue webinar', type: 'string', fieldType: 'text' },
  { name: 'cue_webinar_live_minutes', label: 'Cue webinar live minutes', type: 'number', fieldType: 'number' },
  { name: 'cue_webinar_replay_minutes', label: 'Cue webinar replay minutes', type: 'number', fieldType: 'number' },
];

async function profile(http: Http, token: string): Promise<{ externalId: string; accountName: string }> {
  const r = await callApi(http, 'HubSpot', `${HUBSPOT_API}/oauth/v1/access-tokens/${encodeURIComponent(token)}`, { token });
  if (!ok(r.status)) throw refused('HubSpot', r.status, asString(r.body.message));
  const hub = String(r.body.hub_id ?? '');
  return { externalId: hub || 'hubspot', accountName: asString(r.body.hub_domain) || `HubSpot ${hub}` };
}

/** Makes Cue's contact properties; ones that already exist are fine. Best effort. */
export async function ensureProperties(http: Http, token: string): Promise<void> {
  const inputs = PROPS.map((p) => ({ ...p, groupName: 'contactinformation', description: 'Set by Cue webinar sync' }));
  const r = await callApi(http, 'HubSpot', `${HUBSPOT_API}/crm/v3/properties/contacts/batch/create`, { method: 'POST', token, body: { inputs } });
  if (!ok(r.status) && r.status !== 409 && r.status !== 207) throw refused('HubSpot', r.status, asString(r.body.message));
}

export function hubspotProperties(c: CrmContact): Record<string, string> {
  return {
    ...c.fields, email: c.email, firstname: c.first, lastname: c.last,
    cue_webinar_status: LIVE_LINE(c).slice(0, 250), cue_webinar_name: c.webinarTitle,
    cue_webinar_live_minutes: String(c.liveMinutes), cue_webinar_replay_minutes: String(c.replayMinutes),
  };
}

async function upsertOnce(http: Http, token: string, c: CrmContact): Promise<{ status: number; id: string; message: string }> {
  const body = { inputs: [{ idProperty: 'email', id: c.email, properties: hubspotProperties(c) }] };
  const r = await callApi(http, 'HubSpot', `${HUBSPOT_API}/crm/v3/objects/contacts/batch/upsert`, { method: 'POST', token, body });
  const results = Array.isArray(r.body.results) ? r.body.results : [];
  return { status: r.status, id: asString(asRecord(results[0]).id), message: asString(r.body.message) };
}

export const hubspot: CrmAdapter = {
  vendor: 'hubspot', auth: 'oauth', pkce: false,
  authUrl: (x) => `${HUBSPOT_AUTH_URL}?${new URLSearchParams({ client_id: x.creds.clientId, redirect_uri: x.redirectUri, scope: HUBSPOT_SCOPES.join(' '), state: x.state }).toString()}`,
  async exchange(http, x): Promise<CrmGrant> {
    const r = await postForm(http, `${HUBSPOT_API}/oauth/v1/token`, {
      grant_type: 'authorization_code', client_id: x.creds.clientId, client_secret: x.creds.clientSecret, redirect_uri: x.redirectUri, code: x.code,
    });
    if (r.status !== 200) throw tokenFailure(r.status, r.body);
    const g = standardGrant(r.body, x.now ?? Date.now(), HUBSPOT_SCOPES, 'HubSpot');
    await ensureProperties(http, g.accessToken).catch(() => undefined);
    return { accessToken: g.accessToken, refreshToken: g.refreshToken, expiresAt: g.expiresAt, ...(await profile(http, g.accessToken)) };
  },
  async refresh(http, creds, refreshToken, _login, now) {
    const r = await postForm(http, `${HUBSPOT_API}/oauth/v1/token`, { grant_type: 'refresh_token', client_id: creds.clientId, client_secret: creds.clientSecret, refresh_token: refreshToken });
    if (r.status !== 200) throw tokenFailure(r.status, r.body);
    const g = standardGrant(r.body, now, HUBSPOT_SCOPES, 'HubSpot');
    return { accessToken: g.accessToken, refreshToken: g.refreshToken ?? refreshToken, expiresAt: g.expiresAt };
  },
  async revoke(http, _creds, token) {
    try {
      const r = await http(`${HUBSPOT_API}/oauth/v1/refresh-tokens/${encodeURIComponent(token)}`, { method: 'DELETE' });
      return r.status === 204 || r.status === 200;
    } catch { return false; }
  },
  async upsert(http, link, x) {
    let r = await upsertOnce(http, link.token, x.contact);
    // A portal whose Cue properties were deleted: make them again, then once more.
    if (r.status === 400 && /propert/i.test(r.message)) {
      await ensureProperties(http, link.token);
      r = await upsertOnce(http, link.token, x.contact);
    }
    if (!ok(r.status)) throw refused('HubSpot', r.status, r.message);
    if (!r.id) throw new ConnectorError('transient', 'HubSpot did not say which contact it saved. Trying again.');
    return { externalId: r.id };
  },
};
