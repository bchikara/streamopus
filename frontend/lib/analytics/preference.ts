import { api } from '@/lib/api';
import { failureOf, getData } from '@/lib/net/loadError';

/** Settings > Privacy & data "Share product usage" (REST /api/analytics/preference). `on`: analytics is set up on this server. */
export interface UsageSharing { share: boolean; on: boolean }

function pick(body: Record<string, unknown>): UsageSharing | undefined {
  return typeof body.share === 'boolean' ? { share: body.share, on: body.on === true } : undefined;
}

export const loadUsageSharing = (): Promise<UsageSharing> => getData('/api/analytics/preference', pick);

export async function saveUsageSharing(share: boolean): Promise<UsageSharing> {
  const r = await api.put<unknown>('/api/analytics/preference', { share });
  if (r.success === false) throw failureOf(r);
  const s = pick(r as unknown as Record<string, unknown>);
  if (!s) throw failureOf({ success: false, status: 500 });
  return s;
}
