import { failureOfResponse } from '@/lib/net/loadError';
import { hostFetch } from './api';

/** Webinar CRM sync over REST (backend routes/crmRoutes.ts, services/crm/). */

export type CrmVendor = 'hubspot' | 'salesforce' | 'mailchimp';
export type ContactStatus = 'registered' | 'attended' | 'replay' | 'no-show';
export type SyncState = 'pending' | 'synced' | 'retrying' | 'failed' | 'reconnect';

export interface VendorView {
  vendor: CrmVendor; name: string; auth: 'oauth' | 'api-key'; state: 'ready' | 'not-set-up';
  connection: null | { accountName: string; status: 'connected' | 'reconnect'; lastError?: string; connectedAt: string };
}
export interface SyncChoices { registrants: boolean; attendees: boolean; replay: boolean; noShows: boolean }
export interface WebinarCrm { vendor: CrmVendor | null; mapping: Record<string, string>; sync: SyncChoices; listId: string; webhook: boolean }
export interface ContactRow { registrantId: string; name: string; email: string; state: SyncState; status: ContactStatus | null; error: string | null; syncedAt: string | null; nextTryAt: string | null }
export interface CrmView {
  crm: WebinarCrm; fields: Record<CrmVendor, Array<{ key: string; label: string }>>; vendors: VendorView[];
  contacts: { rows: ContactRow[]; counts: Record<SyncState, number> };
}

export const STATUS_LABEL: Record<ContactStatus, string> = { registered: 'Registered', attended: 'Attended', replay: 'Watched replay', 'no-show': 'No-show' };
export const STATE_LABEL: Record<SyncState, string> = { pending: 'Sending', synced: 'Sent', retrying: 'Trying again', failed: 'Failed', reconnect: 'Needs reconnect' };

const base = (sessionId: string) => `/api/crm/session/${encodeURIComponent(sessionId)}`;
const json = { 'Content-Type': 'application/json' };

async function answer<T>(r: Response): Promise<T | string> {
  const b = (await r.json().catch(() => ({}))) as T & { message?: string };
  return r.ok ? b : b.message ?? 'Something went wrong. Try again.';
}

export async function loadCrm(sessionId: string): Promise<CrmView> {
  const r = await hostFetch(base(sessionId), { cache: 'no-store' });
  if (!r.ok) throw failureOfResponse(r);
  return (await r.json()) as CrmView;
}

export async function saveCrm(sessionId: string, patch: Partial<WebinarCrm>): Promise<CrmView | string> {
  return answer<CrmView>(await hostFetch(base(sessionId), { method: 'PUT', headers: json, body: JSON.stringify(patch) }));
}

/** OAuth vendors: the vendor's sign-in page address; the browser goes there and comes back to this webinar. */
export async function connectUrl(vendor: CrmVendor, sessionId: string): Promise<{ url: string } | string> {
  return answer<{ url: string }>(await hostFetch(`/api/crm/${vendor}/connect`, { method: 'POST', headers: json, body: JSON.stringify({ back: `webinar:${sessionId}` }) }));
}

export async function connectKey(vendor: CrmVendor, apiKey: string): Promise<{ name: string } | string> {
  return answer<{ name: string }>(await hostFetch(`/api/crm/${vendor}/key`, { method: 'POST', headers: json, body: JSON.stringify({ apiKey }) }));
}

export async function disconnectVendor(vendor: CrmVendor): Promise<true | string> {
  const r = await answer<{ success: boolean }>(await hostFetch(`/api/crm/${vendor}`, { method: 'DELETE' }));
  return typeof r === 'string' ? r : true;
}

export async function loadLists(vendor: CrmVendor): Promise<Array<{ id: string; name: string }> | string> {
  const r = await answer<{ lists: Array<{ id: string; name: string }> }>(await hostFetch(`/api/crm/${vendor}/lists`));
  return typeof r === 'string' ? r : r.lists;
}

export async function retryContacts(sessionId: string): Promise<number | string> {
  const r = await answer<{ queued: number }>(await hostFetch(`${base(sessionId)}/retry`, { method: 'POST' }));
  return typeof r === 'string' ? r : r.queued;
}

export async function resendAll(sessionId: string): Promise<number | string> {
  const r = await answer<{ queued: number }>(await hostFetch(`${base(sessionId)}/resend`, { method: 'POST' }));
  return typeof r === 'string' ? r : r.queued;
}
