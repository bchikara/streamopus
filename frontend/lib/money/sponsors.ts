import { hostFetch } from '@/components/tape/webinar/api';
import { failureOfResponse } from '@/lib/net/loadError';
import type { Answer } from './api';

/** Sponsor deals over REST (backend controllers/sponsorController.ts). Bookkeeping only; Cue moves no money for them. */

export type DealState = 'paid' | 'overdue' | 'due-soon' | 'open';
export interface DealView {
  id: string; brand: string; deliverables: string; dueAt: number | null; amount: number; currency: string; amountText: string;
  paid: boolean; paidAt: number | null; link: string; shows: Array<{ id: string; name: string }>; state: DealState; archived: boolean;
}
export interface DealsList { deals: DealView[]; shows: Array<{ id: string; name: string }> }
export interface DealFields { brand: string; deliverables: string; dueAt: string | null; amount: number; currency: string; link: string; sessionIds: string[]; paid?: boolean }

const JSON_HEADERS = { 'Content-Type': 'application/json' };

export async function loadDeals(): Promise<DealsList> {
  const r = await hostFetch('/api/money/sponsors', { cache: 'no-store' });
  if (!r.ok) throw failureOfResponse(r);
  const b = (await r.json()) as DealsList;
  return { deals: b.deals, shows: b.shows };
}

async function send(path: string, method: string, body: unknown): Promise<Answer<DealView | true>> {
  const r = await hostFetch(path, { method, headers: JSON_HEADERS, body: JSON.stringify(body) });
  const b = (await r.json().catch(() => ({}))) as { deal?: DealView; message?: string };
  if (r.ok) return { ok: true, value: b.deal ?? true };
  return { ok: false, message: b.message ?? (r.status === 429 ? 'Too many tries. Wait a little and try again.' : 'Could not save. Try again.') };
}

export const createDeal = (f: DealFields) => send('/api/money/sponsors', 'POST', f);
export const updateDeal = (id: string, patch: Partial<DealFields> & { archived?: boolean }) => send(`/api/money/sponsors/${encodeURIComponent(id)}`, 'PATCH', patch);
export const deleteDeal = (id: string) => send(`/api/money/sponsors/${encodeURIComponent(id)}`, 'DELETE', {});
