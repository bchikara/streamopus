import { api } from '@/lib/api';
import type { CleanStrength, CleanView } from './cleanSound';

/** Sound clean-up copies over REST (/api/tracks/clean-sound, backend controllers/cleanSoundController.ts). Null when the server did not answer. */

type Reply = { success?: boolean; tracks?: CleanView[] };

const viewsOf = (r: Reply): CleanView[] | null => (r.success && Array.isArray(r.tracks) ? r.tracks : null);

/** Asks for the copies that are missing and answers where each stands. */
export async function startClean(ids: string[], strength: CleanStrength): Promise<CleanView[] | null> {
  return viewsOf((await api.post('/api/tracks/clean-sound', { ids, strength })) as Reply);
}

export async function cleanStatus(ids: string[], strength: CleanStrength): Promise<CleanView[] | null> {
  return viewsOf((await api.get(`/api/tracks/clean-sound?ids=${ids.map(encodeURIComponent).join(',')}&strength=${strength}`)) as Reply);
}
