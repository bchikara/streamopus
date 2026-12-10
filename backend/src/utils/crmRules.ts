import { createHash } from 'crypto';
import type { FieldAnswer, WebinarField } from './webinarFields';

/**
 * Webinar CRM sync (tracker web-branded-pages-crm), the rules only: which
 * CRMs, which CRM fields a registration question may fill, the contact's
 * status (registered, attended with live minutes, watched the replay,
 * no-show), when a contact is sent, and the fingerprint that makes a re-send
 * of the same facts a no-op. services/crm/ applies them.
 *
 * Patterns: Livestorm and GoToWebinar's HubSpot integrations (registrants as
 * contacts, attendance and replay views pushed after the event, a status per
 * contact), HubSpot's form field mapping (question -> contact property),
 * Mailchimp tags for segments.
 */

export const CRM_VENDORS = ['hubspot', 'salesforce', 'mailchimp'] as const;
export type CrmVendor = (typeof CRM_VENDORS)[number];
export const isCrmVendor = (v: unknown): v is CrmVendor => typeof v === 'string' && (CRM_VENDORS as readonly string[]).includes(v);

export const VENDOR_NAME: Record<CrmVendor, string> = { hubspot: 'HubSpot', salesforce: 'Salesforce', mailchimp: 'Mailchimp' };
/** How the host connects: an OAuth app the owner registers, or the host's own API key. */
export const VENDOR_AUTH: Record<CrmVendor, 'oauth' | 'api-key'> = { hubspot: 'oauth', salesforce: 'oauth', mailchimp: 'api-key' };

export interface CrmField { key: string; label: string }

/** The CRM fields a question may fill. Email and name are always sent (email is the contact's key). */
export const CRM_FIELDS: Record<CrmVendor, CrmField[]> = {
  hubspot: [
    { key: 'company', label: 'Company name' }, { key: 'jobtitle', label: 'Job title' }, { key: 'phone', label: 'Phone number' },
    { key: 'mobilephone', label: 'Mobile phone number' }, { key: 'website', label: 'Website URL' }, { key: 'city', label: 'City' },
    { key: 'state', label: 'State/Region' }, { key: 'country', label: 'Country/Region' }, { key: 'industry', label: 'Industry' },
    { key: 'message', label: 'Message' },
  ],
  salesforce: [
    { key: 'Company', label: 'Company' }, { key: 'Title', label: 'Title' }, { key: 'Phone', label: 'Phone' }, { key: 'MobilePhone', label: 'Mobile' },
    { key: 'Website', label: 'Website' }, { key: 'City', label: 'City' }, { key: 'State', label: 'State/Province' }, { key: 'Country', label: 'Country' },
    { key: 'Industry', label: 'Industry' }, { key: 'Description', label: 'Description' },
  ],
  mailchimp: [
    { key: 'PHONE', label: 'Phone number (PHONE)' }, { key: 'COMPANY', label: 'Company (COMPANY)' }, { key: 'ADDRESS', label: 'Address (ADDRESS)' },
  ],
};

export type ContactStatus = 'registered' | 'attended' | 'replay' | 'no-show';
export const STATUS_LABEL: Record<ContactStatus, string> = { registered: 'Registered', attended: 'Attended', replay: 'Watched the replay', 'no-show': 'No-show' };

export interface SyncChoices { registrants: boolean; attendees: boolean; replay: boolean; noShows: boolean }

export interface WebinarCrm {
  vendor: CrmVendor | null;
  /** question id -> CRM field key */
  mapping: Record<string, string>;
  sync: SyncChoices;
  /** Mailchimp: the audience (list) contacts go to. */
  listId: string;
  /** Also send each change to the workspace's signed webhooks (Settings > Developer). */
  webhook: boolean;
}

export const CRM_DEFAULTS: WebinarCrm = {
  vendor: null, mapping: {}, sync: { registrants: true, attendees: true, replay: true, noShows: true }, listId: '', webhook: false,
};

export function crmOf(v: Partial<WebinarCrm> | null | undefined): WebinarCrm {
  const c = v ?? {};
  return {
    vendor: isCrmVendor(c.vendor) ? c.vendor : null,
    mapping: c.mapping && typeof c.mapping === 'object' ? { ...c.mapping } : {},
    sync: { ...CRM_DEFAULTS.sync, ...(c.sync ?? {}) },
    listId: typeof c.listId === 'string' ? c.listId : '',
    webhook: c.webhook === true,
  };
}

/** The host's CRM settings for one webinar, merged over what was there; a message for the first thing that is wrong. */
export function sanitizeCrm(input: unknown, prev: WebinarCrm, fields: WebinarField[]): WebinarCrm | string {
  const b = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const out = crmOf(prev);
  if ('vendor' in b) {
    if (b.vendor !== null && b.vendor !== '' && !isCrmVendor(b.vendor)) return 'Pick HubSpot, Salesforce or Mailchimp.';
    out.vendor = isCrmVendor(b.vendor) ? b.vendor : null;
  }
  if ('listId' in b) out.listId = typeof b.listId === 'string' ? b.listId.replace(/[^\w-]/g, '').slice(0, 40) : '';
  if (typeof b.webhook === 'boolean') out.webhook = b.webhook;
  if (b.sync && typeof b.sync === 'object') {
    const s = b.sync as Record<string, unknown>;
    for (const k of Object.keys(CRM_DEFAULTS.sync) as Array<keyof SyncChoices>) if (typeof s[k] === 'boolean') out.sync[k] = s[k] as boolean;
  }
  if ('mapping' in b || 'vendor' in b) {
    const m = readMapping('mapping' in b ? b.mapping : out.mapping, out.vendor, fields);
    if (typeof m === 'string') return m;
    out.mapping = m;
  }
  return out;
}

function readMapping(raw: unknown, vendor: CrmVendor | null, fields: WebinarField[]): Record<string, string> | string {
  if (!vendor || !raw || typeof raw !== 'object') return {};
  const allowed = new Set(CRM_FIELDS[vendor].map((f) => f.key));
  const out: Record<string, string> = {};
  const used = new Set<string>();
  for (const [fieldId, key] of Object.entries(raw as Record<string, unknown>)) {
    if (!key) continue;
    if (!fields.some((f) => f.id === fieldId)) continue;
    if (typeof key !== 'string' || !allowed.has(key)) return `${VENDOR_NAME[vendor]} has no field called "${String(key).slice(0, 40)}".`;
    if (used.has(key)) return `Two questions fill the same ${VENDOR_NAME[vendor]} field. Pick one.`;
    used.add(key);
    out[fieldId] = key;
  }
  return out;
}

/** What is known about one registrant when their contact is sent. */
export interface ContactFacts {
  email: string;
  name: string;
  answers: FieldAnswer[];
  liveSec: number;
  replaySec: number;
  joined: boolean;
  /** The show is over (utils/idleClose.ts showOver), so someone who never came is a no-show. */
  showOver: boolean;
}

export function statusOf(f: Pick<ContactFacts, 'liveSec' | 'replaySec' | 'joined' | 'showOver'>): ContactStatus {
  if (f.liveSec > 0 || f.joined) return 'attended';
  if (f.replaySec > 0) return 'replay';
  return f.showOver ? 'no-show' : 'registered';
}

/** Whether the host's choices send a contact in this status. Registered goes only with "registrants". */
export function wanted(sync: SyncChoices, status: ContactStatus): boolean {
  if (status === 'registered') return sync.registrants;
  if (status === 'attended') return sync.attendees;
  if (status === 'replay') return sync.replay;
  return sync.noShows;
}

export function splitName(name: string): { first: string; last: string } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return { first: parts[0] ?? '', last: '' };
  return { first: parts.slice(0, -1).join(' '), last: parts[parts.length - 1] };
}

/** One contact as every vendor adapter takes it: the mapped answers by CRM field key. */
export interface CrmContact {
  email: string;
  first: string;
  last: string;
  fields: Record<string, string>;
  status: ContactStatus;
  optIn: boolean;
  liveMinutes: number;
  replayMinutes: number;
  webinarTitle: string;
  webinarId: string;
}

/**
 * The contact for one registrant. `optIn` is true only when the host asked a
 * consent question and it was ticked: registering alone agrees to emails
 * about this event, never to marketing (Mailchimp adds such people as
 * transactional, not subscribed).
 */
export function contactOf(f: ContactFacts, crm: WebinarCrm, webinar: { id: string; title: string }, questions: WebinarField[]): CrmContact {
  const fields: Record<string, string> = {};
  for (const a of f.answers) {
    const key = crm.mapping[a.fieldId];
    if (key && a.value) fields[key] = a.value.slice(0, 1000);
  }
  const consentIds = new Set(questions.filter((q) => q.type === 'consent').map((q) => q.id));
  const optIn = f.answers.some((a) => consentIds.has(a.fieldId) && a.value === 'Yes');
  return {
    email: f.email, ...splitName(f.name), fields, status: statusOf(f), optIn,
    liveMinutes: Math.round(f.liveSec / 60), replayMinutes: Math.round(f.replaySec / 60), webinarTitle: webinar.title.slice(0, 200), webinarId: webinar.id,
  };
}

/** Same facts, same fingerprint: a re-send of an unchanged contact is skipped. */
export const contactHash = (vendor: CrmVendor, c: CrmContact, target = ''): string =>
  createHash('sha256').update(JSON.stringify([vendor, target, c])).digest('hex').slice(0, 32);

/* Retries: transient failures try again 1, 5, 30 minutes, 2 and 6 hours later; then the contact is failed and the host is told. */

export const RETRY_WAITS_MS: readonly number[] = [60_000, 300_000, 1_800_000, 7_200_000, 21_600_000];
export const MAX_SYNC_ATTEMPTS = RETRY_WAITS_MS.length + 1;
export const retryWait = (attemptsMade: number, scale = 1): number =>
  Math.round(RETRY_WAITS_MS[Math.min(Math.max(attemptsMade, 1), RETRY_WAITS_MS.length) - 1] * scale);
