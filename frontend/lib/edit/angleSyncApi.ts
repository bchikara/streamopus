import { api } from '@/lib/api';
import type { SyncResult } from './angleSync';

/** Sync by sound over REST (POST /api/edits/:id/angle-sync, backend controllers/angleSyncController.ts). */

export type SyncAnswer = { ok: true; results: SyncResult[] } | { ok: false; message: string };

const isResult = (x: unknown): x is SyncResult => {
  const r = x as Partial<SyncResult> | null;
  return !!r && typeof r.id === 'string' && typeof r.found === 'boolean' && typeof r.offsetSec === 'number' && typeof r.confidence === 'number' && typeof r.driftPpm === 'number';
};

/** Where each camera file sits against the reference file, from their sound. */
export async function syncBySound(editId: string, reference: string, files: string[]): Promise<SyncAnswer> {
  const r = (await api.post(`/api/edits/${encodeURIComponent(editId)}/angle-sync`, { reference, files })) as { success?: boolean; message?: string; status?: number; results?: unknown };
  if (r.success && Array.isArray(r.results)) return { ok: true, results: r.results.filter(isResult) };
  if (r.status === 0) return { ok: false, message: 'Cue could not be reached. Check your connection and try again.' };
  return { ok: false, message: r.message || 'Could not sync these cameras. Try again.' };
}
