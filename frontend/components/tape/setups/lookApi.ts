import { api } from '@/lib/api';
import type { Brand, ColorToken } from '@/lib/stage/brand';
import type { Setup } from './api';

/**
 * A setup's look over REST (docs/THEME_PACKS.md section 11; backend
 * controllers/packLookController.ts). The browser sends only what the
 * creator chose; the server builds the scenes and the brand kit from Cue's
 * own pack manifests, so the restyle shown in a preview (lib/packs/look.ts)
 * is never what gets saved.
 */

export interface LookIntent {
  /** `change`: restyle with a pack; `update`: the pack's newer version; `tune`: palette, colours, fonts, words or logo. */
  mode: 'change' | 'update' | 'tune';
  packId: string;
  /** The pack version the browser knows; the server refuses if it has another one. */
  version?: string;
  palette?: string;
  colors?: Partial<Record<ColorToken, string>>;
  fonts?: Partial<Brand['fonts']>;
  fields?: Record<string, string>;
  logo?: string;
  /** The kit name typed when using a pack from the gallery (the server makes the kit). */
  brandName?: string;
}

type Body = { success?: boolean; status?: number; message?: string; setup?: Setup; brand?: Brand & { id: string }; needsConfirm?: boolean; switched?: boolean };
export interface LookResult { setup?: Setup; brand?: Brand & { id: string }; error?: string; conflict?: Setup; needsConfirm?: boolean }

const result = (r: Body): LookResult => {
  if (r.success && r.setup) return { setup: r.setup, brand: r.brand };
  if (r.needsConfirm) return { needsConfirm: true, error: r.message };
  if (r.status === 409 && r.setup) return { conflict: r.setup, error: r.message };
  return { error: r.message ?? 'Could not change the look.' };
};

/** From the Setups Look tab; `rev` guards against a newer edit in another tab. */
export async function saveLook(setupId: string, intent: LookIntent, rev: number): Promise<LookResult> {
  return result((await api.put(`/api/setups/${setupId}/look`, { ...intent, scenesRev: rev })) as Body);
}

/** From the Show panel: goes to air at once; a pack switch on air answers `needsConfirm` until `confirm` is sent. */
export async function sessionLook(sessionId: string, intent: LookIntent, confirm = false): Promise<LookResult> {
  return result((await api.post(`/api/sessions/${sessionId}/look`, { ...intent, confirm })) as Body);
}
