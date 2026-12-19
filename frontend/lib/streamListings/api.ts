import { api } from '@/lib/api';
import { API_BASE_URL } from '@/lib/api-config';

/** Stream listings over REST (/api/sessions/:id/stream-listings); shapes mirror backend services/social/scheduledStreams.ts. */

export type ListingPlatform = 'youtube' | 'twitch';
export type Privacy = 'public' | 'unlisted' | 'private';

export interface Candidate { setupId: string; setupName: string; destinationId: string; platform: ListingPlatform; label: string | null; accountName: string | null; setUp: boolean }
export interface Listing {
  setupId: string; destinationId: string; platform: ListingPlatform; title: string; description: string; privacy: Privacy; madeForKids: boolean;
  hasThumbnail: boolean; state: 'scheduled' | 'used' | 'cancelled' | 'failed'; startAt: string; watchUrl: string | null; error: string | null; note: string | null; onPlatform: boolean;
}
export interface ListingsView {
  session: { id: string; name: string; status: string; startAt: string | null };
  candidates: Candidate[];
  listings: Listing[];
  quota: { left: number; low: boolean; message: string | null };
}

type Body = { success?: boolean; message?: string; listing?: Listing } & Partial<ListingsView>;

export async function loadListings(sessionId: string): Promise<ListingsView> {
  const r = (await api.get(`/api/sessions/${encodeURIComponent(sessionId)}/stream-listings`)) as Body;
  if (!r.success || !r.candidates || !r.session || !r.quota) throw new Error(r.message ?? 'Could not load the listings.');
  return { session: r.session, candidates: r.candidates, listings: r.listings ?? [], quota: r.quota };
}

export interface ListingFields { title: string; description: string; privacy: Privacy; madeForKids: boolean }

const path = (sessionId: string, destinationId: string) => `/api/sessions/${encodeURIComponent(sessionId)}/stream-listings/${encodeURIComponent(destinationId)}`;

export async function saveListing(sessionId: string, c: Candidate, f: ListingFields): Promise<Listing | string> {
  const r = (await api.put(path(sessionId, c.destinationId), { setupId: c.setupId, ...f })) as Body;
  return r.listing ?? r.message ?? 'Could not save the listing.';
}

export async function removeListing(sessionId: string, destinationId: string): Promise<Listing | string> {
  const r = (await api.delete(path(sessionId, destinationId))) as Body;
  return r.listing ?? r.message ?? 'Could not remove the listing.';
}

/** The image goes as its own bytes (JPEG or PNG, up to 2 MB); the server checks what it really is. */
export async function uploadThumbnail(sessionId: string, destinationId: string, file: File): Promise<Listing | string> {
  if (file.size > 2 * 1024 * 1024) return 'YouTube takes thumbnails up to 2 MB.';
  try {
    const res = await fetch(`${API_BASE_URL}${path(sessionId, destinationId)}/thumbnail`, {
      method: 'PUT', credentials: 'include', headers: { 'Content-Type': file.type === 'image/png' ? 'image/png' : 'image/jpeg' }, body: file,
    });
    const r = (await res.json().catch(() => ({}))) as Body;
    return r.listing ?? r.message ?? 'Could not send the thumbnail.';
  } catch {
    return 'Could not reach Cue. Try again.';
  }
}
