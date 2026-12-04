import { api } from '@/lib/api';
import type { Brand } from '@/lib/stage/brand';
import type { Scene } from '@/lib/stage/scene';
import type { Setup } from './api';

/**
 * A setup's look over REST (docs/THEME_PACKS.md section 4; backend
 * controllers/packLookController.ts): the restyled scenes and the brand kit
 * in one write. The server accepts only changes to pack-owned parts.
 */

type Body = { success?: boolean; status?: number; message?: string; setup?: Setup; brand?: Brand & { id: string }; needsConfirm?: boolean; switched?: boolean };
export interface LookResult { setup?: Setup; brand?: Brand & { id: string }; error?: string; conflict?: Setup; needsConfirm?: boolean }

const result = (r: Body): LookResult => {
  if (r.success && r.setup) return { setup: r.setup, brand: r.brand };
  if (r.needsConfirm) return { needsConfirm: true, error: r.message };
  if (r.status === 409 && r.setup) return { conflict: r.setup, error: r.message };
  return { error: r.message ?? 'Could not change the look.' };
};

/** From the Setups Look tab; `rev` guards against a newer edit in another tab. */
export async function saveLook(setupId: string, scenes: Scene[], brand: Brand, rev: number): Promise<LookResult> {
  return result((await api.put(`/api/setups/${setupId}/look`, { scenes, brand, scenesRev: rev })) as Body);
}

/** From the Show panel: goes to air at once; a pack switch on air answers `needsConfirm` until `confirm` is sent. */
export async function sessionLook(sessionId: string, scenes: Scene[], brand: Brand, confirm = false): Promise<LookResult> {
  return result((await api.post(`/api/sessions/${sessionId}/look`, { scenes, brand, confirm })) as Body);
}
