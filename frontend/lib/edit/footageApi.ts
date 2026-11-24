import { api } from '@/lib/api';
import type { FootageKind, FootageView, StoredSample } from './footage';

/** Steady picture and Keep in frame over REST (/api/tracks/footage, backend controllers/footageController.ts). Null when the server did not answer. */

type Reply = { success?: boolean; tracks?: FootageView[] };

const viewsOf = (r: Reply): FootageView[] | null => (r.success && Array.isArray(r.tracks) ? r.tracks : null);

/** Asks for what is missing and answers where each stands. */
export async function startFootage(ids: string[], kind: FootageKind): Promise<FootageView[] | null> {
  return viewsOf((await api.post('/api/tracks/footage', { ids, kind })) as Reply);
}

/** Where the person is in one camera, once it has been worked out. */
export async function subjectSamples(trackId: string): Promise<StoredSample[] | null> {
  const r = (await api.get(`/api/tracks/${encodeURIComponent(trackId)}/subject`)) as { success?: boolean; samples?: StoredSample[] };
  return r.success && Array.isArray(r.samples) ? r.samples : null;
}
