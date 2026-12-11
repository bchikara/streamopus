import { api } from '@/lib/api';

/** Drips over REST (/api/social/drips); shapes mirror backend services/social/drip.ts. */

export type DripPlatform = 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'linkedin' | 'x';
export interface DripAccount { id: string; platform: DripPlatform; name: string }
export interface PlanItem { clipId: string; name: string; at: string; captions: Partial<Record<DripPlatform, string>> }
export interface DripPlan { items: PlanItem[]; accounts: DripAccount[]; timeZone: string; days: number; perDay: number }
export interface Drip {
  id: string; name: string; status: 'active' | 'cancelled' | 'done'; days: number; perDay: number; accountIds: string[]; createdAt: string;
  items: Array<{ clipId: string; name: string; at: string; posts: Array<{ id: string; platform: DripPlatform; status: string; caption: string }> }>;
}
export type Res<T> = { ok: true; value: T } | { ok: false; message: string };

type Body = { success?: boolean; message?: string; plan?: DripPlan; drip?: Drip; drips?: Drip[]; cancelled?: number };
const res = <T>(r: Body, v: T | undefined, fallback: string): Res<T> => (r.success && v !== undefined ? { ok: true, value: v } : { ok: false, message: r.message ?? fallback });

export interface DripAsk { clips: string[]; accountIds: string[]; days: number; perDay: number }

export async function planDrip(ask: DripAsk): Promise<Res<DripPlan>> {
  const r = (await api.post('/api/social/drips/plan', ask)) as Body;
  return res(r, r.plan, 'Could not plan the drip.');
}

export async function createDrip(ask: DripAsk, items: PlanItem[], requestKey: string): Promise<Res<Drip>> {
  const r = (await api.post('/api/social/drips', { ...ask, items, requestKey })) as Body;
  return res(r, r.drip, 'Could not schedule the drip.');
}

export async function listDrips(): Promise<Res<Drip[]>> {
  const r = (await api.get('/api/social/drips')) as Body;
  return res(r, r.drips, 'Could not load your drips.');
}

export async function moveDripItem(id: string, clipId: string, at: string): Promise<Res<Drip>> {
  const r = (await api.patch(`/api/social/drips/${encodeURIComponent(id)}`, { items: [{ clipId, at }] })) as Body;
  return res(r, r.drip, 'Could not move it.');
}

export async function cancelDrip(id: string): Promise<Res<number>> {
  const r = (await api.delete(`/api/social/drips/${encodeURIComponent(id)}`)) as Body;
  return res(r, r.cancelled, 'Could not cancel the drip.');
}
