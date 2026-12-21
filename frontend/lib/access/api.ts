import { api } from '@/lib/api';
import { getData } from '@/lib/net/loadError';

/**
 * Show guests and "Request access" (backend controllers/accessController.ts,
 * services/access/). The server checks every role; the screen only offers
 * what `can` says.
 */

export type GuestRole = 'commenter' | 'editor';

export interface Guest { id: string; email: string; name: string | null; role: GuestRole; expiresAt: string | null; joined: boolean }
export interface GuestList { guests: Guest[]; can: { commenter: boolean; editor: boolean } }
export interface SharedShow { id: string; name: string; role: GuestRole; workspace: string; expiresAt: string | null }
export interface AccessRequestView { id: string; status: 'pending' | 'approved' | 'denied'; show: { id: string; name: string }; who: { name: string; email: string }; message: string; via: string; createdAt: string; role?: GuestRole }

export type Result<T> = { ok: true; value: T } | { ok: false; message: string };

const base = '/api/access';

export const ROLE_WORDS: Record<GuestRole, { label: string; hint: string }> = {
  commenter: { label: 'Can comment', hint: 'Watches and comments. No seat.' },
  editor: { label: 'Can edit', hint: 'Also edits this show. Uses a seat.' },
};

export const loadGuests = (projectId: string): Promise<GuestList> =>
  getData(`${base}/shows/${encodeURIComponent(projectId)}/guests`, (b) => (Array.isArray(b.guests) ? { guests: b.guests as Guest[], can: (b.can as GuestList['can']) ?? { commenter: false, editor: false } } : undefined));

export const loadShared = (): Promise<SharedShow[]> => getData(`${base}/shared`, (b) => (Array.isArray(b.shows) ? b.shows as SharedShow[] : undefined));

export const loadRequest = (id: string): Promise<AccessRequestView> => getData(`${base}/requests/${encodeURIComponent(id)}`, (b) => b.request as AccessRequestView | undefined);

async function post<T>(path: string, body: unknown, pick: (b: Record<string, unknown>) => T): Promise<Result<T>> {
  const r = await api.post<unknown>(path, body);
  if (r.success === false) return { ok: false, message: r.message || 'That did not work. Try again.' };
  return { ok: true, value: pick(r as unknown as Record<string, unknown>) };
}

export const shareShow = (projectId: string, input: { email: string; role: GuestRole; expiresInDays?: number | null }) =>
  post(`${base}/shows/${encodeURIComponent(projectId)}/guests`, input, (b) => b.guest as Guest);

export async function unshare(projectId: string, guestId: string): Promise<Result<true>> {
  const r = await api.delete<unknown>(`${base}/shows/${encodeURIComponent(projectId)}/guests/${encodeURIComponent(guestId)}`);
  return r.success === false ? { ok: false, message: r.message || 'That did not work. Try again.' } : { ok: true, value: true };
}

/** Always "sent" unless the caller can already open it ("open"). */
export const askForAccess = (input: { projectId?: string; token?: string; message?: string }) =>
  post(`${base}/requests`, input, (b) => ({ state: String(b.state), projectId: typeof b.projectId === 'string' ? b.projectId : null }));

export const answerRequest = (id: string, decision: 'approve' | 'deny', role: GuestRole) =>
  post(`${base}/requests/${encodeURIComponent(id)}/decision`, { decision, role }, (b) => b.request as AccessRequestView);
