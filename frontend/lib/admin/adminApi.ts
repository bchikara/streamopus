import { api } from '@/lib/api';
import { failureOf, getData } from '@/lib/net/loadError';
import type { Funnel } from './funnelView';

/**
 * REST for the internal admin console (backend routes/adminRoutes.ts, staff
 * only: SUPPORT_STAFF_IDS + ADMIN_USER_ID, checked on the server for every
 * request). Every read and action is audit-logged there.
 */

export interface UserHit { id: string; name: string; email: string; provider: string; suspended: boolean; createdAt: string; via: string }
export interface ReportRow {
  id: string; status: 'open' | 'actioned' | 'dismissed'; reason: string; details: string; email: string | null;
  target: { kind: string; id: string | null; editId: string | null; label: string; url: string | null };
  owner: { id: string; name: string; email: string; suspended: boolean } | null;
  action: string | null; note: string; handledBy: string | null; handledAt: string | null; createdAt: string;
  down?: boolean; sameTarget?: number; ownerReports?: number;
}
export interface AuditRow { id: string; actorId: string | null; actor: 'staff' | 'system'; action: string; userId: string | null; ref: { kind: string; id: string } | null; detail: string; at: string }
export interface Usage { usedSeconds: number; limitSeconds: number }
export interface UserDetail {
  account: { id: string; name: string; email: string; provider: string; emailVerified: boolean; createdAt: string; suspension: { at: string; reason: string } | null; twoStep?: { since: string } | null };
  plan: { stored: string; effective: string; comp: { plan: string; until: string | null; note: string } | null; subscription: { status: string; plan: string | null; hasCustomer: boolean } | null; billingReady: boolean };
  usage: { period: string; ai: Usage; stream: Usage; storage: { usedBytes: number; limitBytes: number }; enforced: boolean };
  workspaces: Array<{ id: string; name: string; role: string; members: number; personal: boolean }>;
  sessions: Array<{ id: string; name: string; status: string; createdAt: string | null }>;
  posts: Array<{ id: string; platform: string; account: string; status: string; hold: string | null; scheduledAt: string | null; error: string }>;
  tickets: Array<{ id: string; status: string; updatedAt: string | null; preview: string; messages: number }>;
  apiKeys: number;
  reports: ReportRow[];
  dmca: Array<{ id: string; status: string; work: string; strike: boolean; createdAt: string }>;
  strikes: number;
}
export interface DmcaCaseView {
  id: string; status: string; complainant: { name: string; address: string; phone: string; email: string; signature: string; onBehalfOf?: string };
  work: string; urls: string[]; targets: Array<{ kind: string; id: string | null; label: string; url: string | null; ownerId: string | null }>;
  ownerId: string | null; strike: boolean; counter: { name: string; email: string; explanation: string; at: string } | null;
  restoreAfter: string | null; note: string; createdAt: string;
}

export type Done<T> = { ok: true; value: T } | { ok: false; message: string };

async function act<T>(path: string, body: unknown, pick: (b: Record<string, unknown>) => T): Promise<Done<T>> {
  const r = await api.post<unknown>(path, body);
  if (r.success === false) return { ok: false, message: failureOf(r).message || 'That did not go through.' };
  return { ok: true, value: pick(r as unknown as Record<string, unknown>) };
}

export const adminMe = () => getData('/api/admin/me', (b) => (b.staff === true ? true : null));
export const searchPeople = (q: string) => getData(`/api/admin/users?q=${encodeURIComponent(q)}`, (b) => b.users as UserHit[]);
export const loadPerson = (id: string) => getData(`/api/admin/users/${encodeURIComponent(id)}`, (b) => ({ user: b.user as UserDetail, audit: b.audit as AuditRow[], isStaff: b.isStaff === true }));
export const loadReports = (view: string) => getData(`/api/admin/reports?view=${view}`, (b) => ({ rows: b.rows as ReportRow[], open: (b.counts as { open: number }).open }));
export const loadReport = (id: string) => getData(`/api/admin/reports/${encodeURIComponent(id)}`, (b) => b.report as ReportRow);
export const loadCases = (view: string) => getData(`/api/admin/dmca?view=${view}`, (b) => b.cases as DmcaCaseView[]);
export const loadCase = (id: string) => getData(`/api/admin/dmca/${encodeURIComponent(id)}`, (b) => ({ case: b.case as DmcaCaseView, strikes: Number(b.strikes ?? 0) }));
export const loadAudit = (userId?: string) => getData(`/api/admin/audit${userId ? `?userId=${encodeURIComponent(userId)}` : ''}`, (b) => ({ rows: b.rows as AuditRow[], people: b.people as Record<string, { name: string; email: string }> }));

export const loadFunnel = (weeks: number, via: string | null) =>
  getData(`/api/admin/funnel?weeks=${weeks}${via ? `&via=${encodeURIComponent(via)}` : ''}`, (b) => b.funnel as Funnel);

export const personAction = (id: string, what: 'suspend' | 'unsuspend' | 'resend-verification' | 'sign-out-everywhere' | 'reset-two-step' | 'plan' | 'refund' | 'view-as', body: Record<string, unknown> = {}) =>
  act(`/api/admin/users/${encodeURIComponent(id)}/${what}`, body, (b) => b);
export const reportAction = (id: string, action: string, note: string) =>
  act(action === 'restore' ? `/api/admin/reports/${id}/restore` : `/api/admin/reports/${id}/action`, { action, note }, (b) => b.report as ReportRow);
export const caseStep = (id: string, step: 'takedown' | 'reject' | 'restore' | 'uphold', note: string) =>
  act(`/api/admin/dmca/${id}/${step}`, { note }, (b) => b.case as DmcaCaseView);

export interface ViewAsState { userId: string; name: string; email: string; staff: string; until: string }
export async function viewAsStatus(): Promise<ViewAsState | null> {
  const r = await api.get<unknown>('/api/auth/view-as');
  const b = r as unknown as { viewAs?: ViewAsState | null };
  return b.viewAs ?? null;
}
/** Ends the view, then the refresh cookie hands the staff member's own sign-in back. */
export async function endViewAs(): Promise<void> {
  await api.post('/api/auth/view-as/end');
  await api.post('/api/auth/refresh');
}
