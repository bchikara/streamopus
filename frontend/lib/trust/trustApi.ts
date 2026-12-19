import { api } from '@/lib/api';
import { API_BASE_URL } from '@/lib/api-config';

/**
 * REST for trust and safety's public side (backend routes/trustRoutes.ts):
 * the Report link, the DMCA notice and the owner's counter-notice. The page's
 * own token goes to the server, which works out what it points at and never
 * stores the token.
 */

export const REPORT_REASONS = [
  { id: 'copyright', label: 'Copyright', hint: 'It uses my work without permission' },
  { id: 'harassment', label: 'Harassment or bullying', hint: 'It targets or threatens someone' },
  { id: 'illegal', label: 'Illegal content', hint: 'It breaks the law' },
  { id: 'spam', label: 'Spam or misleading', hint: 'Scams, fake giveaways, repeated junk' },
  { id: 'other', label: 'Something else', hint: 'Tell us below' },
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number]['id'];

export type ReportTarget =
  | { kind: 'webinar'; token: string }
  | { kind: 'register'; id: string }
  | { kind: 'review'; token: string }
  | { kind: 'episode'; slug: string; guid: string }
  | { kind: 'podcast'; slug: string }
  | { kind: 'link'; url: string };

export type Sent = { ok: true; message: string; reference?: string; restoreAfter?: string | null } | { ok: false; status: number; message: string; field?: string };

async function post(path: string, body: unknown, withCookies = false): Promise<Sent> {
  try {
    const r = await fetch(`${API_BASE_URL}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      ...(withCookies ? { credentials: 'include' as const } : { credentials: 'omit' as const }),
    });
    const b = (await r.json().catch(() => ({}))) as { message?: string; error?: string; field?: string; reference?: string; restoreAfter?: string | null };
    if (r.ok) return { ok: true, message: b.message ?? 'Sent.', reference: b.reference, restoreAfter: b.restoreAfter };
    const message = r.status === 429 ? (b.message || 'You have sent a lot of these. Try again later.') : (b.message || b.error || 'That did not go through. Try again.');
    return { ok: false, status: r.status, message, field: b.field };
  } catch {
    return { ok: false, status: 0, message: 'Cue could not be reached. Check your connection and try again.' };
  }
}

export interface ReportBody { target: ReportTarget; reason: ReportReason; details: string; email: string }

/** The reporter may be signed in (the report notes who), so cookies go along. */
export const sendReport = (b: ReportBody): Promise<Sent> => post('/api/trust/reports', b, true);

export interface DmcaBody {
  name: string; address: string; phone: string; email: string; work: string; urls: string;
  onBehalfOf: string; goodFaith: boolean; accurate: boolean; signature: string;
}
export const sendDmcaNotice = (b: DmcaBody): Promise<Sent> => post('/api/trust/dmca', b);

export interface CounterBody { name: string; address: string; phone: string; email: string; explanation: string; mistake: boolean; consent: boolean; signature: string }
export const sendCounterNotice = (id: string, b: CounterBody): Promise<Sent> => post(`/api/trust/dmca/${encodeURIComponent(id)}/counter`, b, true);

export interface OwnerCase {
  id: string; status: string; work: string; complainant: string; items: Array<{ kind: string; label: string }>;
  receivedAt: string; actionedAt: string | null; counteredAt: string | null; restoreAfter: string | null; canCounter: boolean;
}

export async function loadOwnerCase(id: string): Promise<{ ok: true; case: OwnerCase } | { ok: false; status: number }> {
  const r = await api.get<unknown>(`/api/trust/dmca/${encodeURIComponent(id)}`);
  const b = r as unknown as { success?: boolean; status?: number; case?: OwnerCase };
  return b.success && b.case ? { ok: true, case: b.case } : { ok: false, status: b.status ?? 0 };
}
