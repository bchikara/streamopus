import { API_BASE_URL } from '@/lib/api-config';
import type { SupportContext } from '@/lib/support/supportContext';

/** REST calls for support chat (backend routes/supportRoutes.ts). Guests sign in with a bearer token, so it is sent too. */

export interface SupportMessage { id: string; from: 'person' | 'team'; body: string; createdAt: string }
export interface SupportThread {
  id: string;
  status: 'open' | 'closed';
  /** waiting (for the team), answered, closed. Older servers leave it out. */
  state?: 'waiting' | 'answered' | 'closed';
  sessionId?: string;
  replyEmail?: string;
  context?: SupportContext;
  messages: SupportMessage[];
  /** Oldest unanswered message, for the expected reply time; null once answered. Older servers leave it out. */
  waitingSince?: string | null;
  /** Minutes the latest team reply took. */
  lastReplyMins?: number | null;
  createdAt: string;
  updatedAt: string;
}

export type SupportResult<T> = { ok: true; data: T } | { ok: false; message: string };

async function call<T>(method: 'GET' | 'POST', path: string, pick: (b: Record<string, unknown>) => T, body?: unknown): Promise<SupportResult<T>> {
  let token: string | null = null;
  try { token = localStorage.getItem('token'); } catch { /* storage blocked: the cookie still signs in */ }
  try {
    const r = await fetch(`${API_BASE_URL}/api/support${path}`, {
      method,
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const json = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (!r.ok) return { ok: false, message: typeof json.message === 'string' ? json.message : 'Could not reach support. Try again in a moment.' };
    return { ok: true, data: pick(json) };
  } catch {
    return { ok: false, message: 'You look offline. Your message is still here; send it again when you are back.' };
  }
}

const thread = (b: Record<string, unknown>) => b.thread as SupportThread;

/** The team's status notice (also on /status). */
export interface SupportNotice { level: 'maintenance' | 'degraded' | 'outage'; body: string; startedAt: string }

export interface SupportList { threads: SupportThread[]; accountEmail: string | null; signedIn: boolean; replyPromise: string | null; replyHours: number | null; notice: SupportNotice | null }

export function listSupportThreads(): Promise<SupportResult<SupportList>> {
  return call('GET', '/threads', (b) => ({
    replyHours: typeof b.replyHours === 'number' && b.replyHours > 0 ? b.replyHours : null,
    threads: (b.threads as SupportThread[]) ?? [],
    accountEmail: (b.accountEmail as string | null) ?? null,
    // Older servers leave it out: an account email then means a signed-in account.
    signedIn: typeof b.signedIn === 'boolean' ? b.signedIn : typeof b.accountEmail === 'string',
    replyPromise: typeof b.replyPromise === 'string' ? b.replyPromise : null,
    notice: (b.notice as SupportNotice | null) ?? null,
  }));
}

export function createSupportThread(input: { body: string; context?: SupportContext; replyEmail?: string }): Promise<SupportResult<SupportThread>> {
  return call('POST', '/threads', thread, input);
}

export function sendSupportMessage(id: string, input: { body: string; replyEmail?: string }): Promise<SupportResult<SupportThread>> {
  return call('POST', `/threads/${encodeURIComponent(id)}/messages`, thread, input);
}
