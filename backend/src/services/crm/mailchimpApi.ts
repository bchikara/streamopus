import { createHash } from 'crypto';
import { callApi, ok, refused } from '../connectors/restCall';
import { asRecord, asString, ConnectorError, type CrmAdapter, type CrmLink, type Http } from './types';
import { STATUS_LABEL, type ContactStatus, type CrmContact } from '../../utils/crmRules';

/**
 * Mailchimp Marketing API with the host's own API key (Account > Extras > API
 * keys), Mailchimp's advice for a tool that serves one account. The key's
 * suffix names the data centre (`…-us21`); Cue builds the API host from that
 * suffix only (`https://<dc>.api.mailchimp.com/3.0`), so a pasted key can
 * never send Cue anywhere else. HTTP Basic with the key as the password.
 *
 * A registrant is a member of the audience the host picked, written with
 * `PUT /lists/{id}/members/{md5(lower email)}` (create or update, so a re-send
 * is one member). New members are `transactional` (they agreed to emails about
 * the event only) unless they ticked the host's own consent question, then
 * `subscribed`; an existing member's status is never changed. Tags: the
 * webinar's name, and one of Registered / Attended / Watched the replay /
 * No-show made active with the other three inactive.
 * Docs: mailchimp.com/developer/marketing/api/list-members/ (PUT, tags).
 * OWNER-CONFIRM: not yet run against a real account.
 */

export const MAILCHIMP_KEY = /^[0-9a-f]{32}-(us\d{1,2})$/;

export function apiBaseOfKey(key: string): string | null {
  const m = MAILCHIMP_KEY.exec(key.trim());
  return m ? `https://${m[1]}.api.mailchimp.com/3.0` : null;
}

const basic = (key: string) => ({ authorization: `Basic ${Buffer.from(`cue:${key}`).toString('base64')}` });
export const memberHash = (email: string): string => createHash('md5').update(email.toLowerCase()).digest('hex');
const STATUSES: ContactStatus[] = ['registered', 'attended', 'replay', 'no-show'];

function call(http: Http, link: CrmLink, path: string, method = 'GET', body?: unknown) {
  if (!link.apiBase) throw new ConnectorError('reconnect', 'Connect Mailchimp again.');
  return callApi(http, 'Mailchimp', `${link.apiBase}${path}`, { method, token: link.token, body, headers: basic(link.token) });
}

function mergeFields(c: CrmContact): Record<string, string> {
  return { ...c.fields, FNAME: c.first, LNAME: c.last };
}

export const mailchimp: CrmAdapter = {
  vendor: 'mailchimp', auth: 'api-key', pkce: false,
  async connectKey(http, key) {
    const apiBase = apiBaseOfKey(key);
    if (!apiBase) throw new ConnectorError('fatal', 'That does not look like a Mailchimp API key. It ends with your data centre, like -us21.', 400);
    const r = await call(http, { token: key.trim(), apiBase }, '/');
    if (r.status === 401 || r.status === 403) throw new ConnectorError('fatal', 'Mailchimp did not accept that API key.', 400);
    if (!ok(r.status)) throw refused('Mailchimp', r.status, asString(r.body.detail));
    return { accessToken: key.trim(), apiBase, externalId: asString(r.body.account_id) || 'mailchimp', accountName: asString(r.body.account_name) || 'Mailchimp' };
  },
  async lists(http, link) {
    const r = await call(http, link, '/lists?count=100&fields=lists.id,lists.name');
    if (!ok(r.status)) throw refused('Mailchimp', r.status, asString(r.body.detail));
    const rows = Array.isArray(r.body.lists) ? r.body.lists : [];
    return rows.map((l) => ({ id: asString(asRecord(l).id), name: asString(asRecord(l).name) })).filter((l) => /^[\w-]{1,40}$/.test(l.id));
  },
  async upsert(http, link, x) {
    if (!/^[\w-]{1,40}$/.test(x.listId)) throw new ConnectorError('fatal', 'Pick the Mailchimp audience registrants go to.');
    const c = x.contact;
    const hash = memberHash(c.email);
    const base = `/lists/${encodeURIComponent(x.listId)}/members/${hash}`;
    const r = await call(http, link, base, 'PUT', { email_address: c.email, status_if_new: c.optIn ? 'subscribed' : 'transactional', merge_fields: mergeFields(c) });
    if (!ok(r.status)) throw refused('Mailchimp', r.status, asString(r.body.detail));
    const tags = [
      { name: `Cue webinar: ${c.webinarTitle}`.slice(0, 100), status: 'active' },
      ...STATUSES.map((s) => ({ name: `Cue: ${STATUS_LABEL[s]}`, status: s === c.status ? 'active' : 'inactive' })),
    ];
    const t = await call(http, link, `${base}/tags`, 'POST', { tags });
    if (!ok(t.status)) throw refused('Mailchimp', t.status, asString(t.body.detail));
    return { externalId: asString(r.body.id) || hash };
  },
};
