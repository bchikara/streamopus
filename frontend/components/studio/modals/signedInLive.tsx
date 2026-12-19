'use client';

import { api } from '@/lib/api';

/**
 * Go live by signing in (stream-oauth-connect): just before the stream
 * starts, the server makes the YouTube broadcast or reads the Twitch key for
 * each signed-in destination (POST /api/social/live/prepare) and keeps the
 * address and key itself; the dialog gets a handle to go live with
 * (lib/studio/liveTargets.ts). A destination that cannot go live says why
 * on its own row; the others still go.
 */

export interface SignedInRef {
  setupId: string;
  destinationId: string;
  account: { id: string; name: string; platform: string; status: 'connected' | 'reconnect'; canLive: boolean } | null;
  /** Set when this server has no app keys for the platform: the calm line to show instead of "Signed in as". */
  notSetUp?: string | null;
}

export type PrepareResult =
  | { destinationId: string; ok: true; handle: string; watchUrl?: string; note?: string }
  | { destinationId: string; ok: false; message: string; help?: string; reconnect?: boolean };

type Reply = { success?: boolean; message?: string; status?: number; results?: PrepareResult[] };

export async function prepareSignedIn(sessionId: string, refs: SignedInRef[], title: string, description: string): Promise<{ ok: true; results: PrepareResult[] } | { ok: false; message: string }> {
  const r = (await api.post('/api/social/live/prepare', {
    sessionId, title, description, items: refs.map((x) => ({ setupId: x.setupId, destinationId: x.destinationId })),
  })) as Reply;
  if (r.success && r.results) return { ok: true, results: r.results };
  return { ok: false, message: r.status === 0 ? 'Cue could not be reached. Check your connection.' : r.message || 'Could not set up the signed-in destinations.' };
}

/** The show did not go out after all: end the YouTube broadcasts made for it, so the channel is not left with an empty one. */
export async function endSignedIn(sessionId: string): Promise<void> {
  await api.post('/api/social/live/end', { sessionId }).catch(() => undefined);
}

const FIELD = 'w-full rounded-[12px] border-[1.5px] border-black/25 bg-white px-3 py-2 text-[14px] text-black outline-none placeholder:text-[#4A4E55] focus:border-black';

/**
 * Title and description for the signed-in destinations, once for all of
 * them (Restream's "Titles": one title applied to every channel), filled
 * from the show's name.
 */
export function LiveDetails({ title, description, onTitle, onDescription, platforms }: { title: string; description: string; onTitle: (v: string) => void; onDescription: (v: string) => void; platforms: string }) {
  return (
    <section className="space-y-2" aria-label="Stream title">
      <p className="text-[14px] font-semibold">Title</p>
      <input value={title} onChange={(e) => onTitle(e.target.value)} maxLength={140} placeholder="What is this show about?" aria-label="Stream title" className={FIELD} />
      <textarea value={description} onChange={(e) => onDescription(e.target.value)} maxLength={5000} rows={2} placeholder="Description (optional)" aria-label="Stream description" className={FIELD} />
      <p className="text-[12px] text-[#4A4E55]">Set on {platforms} when you go live. YouTube takes up to 100 characters, Twitch 140.</p>
    </section>
  );
}
