'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowLeft, ExternalLink, ImageUp, Loader2 } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { PlatformMark } from '../setups/PlatformMark';
import { BTN_PRIMARY, BTN_SECONDARY, CHECKBOX, CHIP, FOCUS, SEGMENT, SEGMENTED } from '../ui';
import { loadListings, removeListing, saveListing, uploadThumbnail, type Candidate, type Listing, type ListingFields, type ListingsView, type Privacy } from '@/lib/streamListings/api';

/**
 * Stream listings for one booking (tracker stream-titles-schedule).
 * Pattern from YouTube Studio's scheduled streams and Restream Events: each
 * signed-in destination gets its own title, description, thumbnail and
 * privacy, and "Save listing" puts the upcoming stream on the platform now,
 * so viewers can find it and set a reminder. The booking stays the clock:
 * moving it moves every listing, cancelling it removes them. Each card says
 * its own state in place (upcoming, could not list, removed); a refusal
 * never blocks the rest. Reached from the booking's menu in Bookings.
 */

const FIELD = 'w-full rounded-[12px] border border-[#C9CDD2] bg-white px-3 py-2.5 text-[15px] outline-none focus:border-black';
const NAME = { youtube: 'YouTube', twitch: 'Twitch' } as const;

function stateChip(l: Listing | undefined): string {
  if (!l || l.state === 'cancelled') return 'Not listed';
  if (l.state === 'failed') return 'Could not list';
  if (l.state === 'used') return 'Went live';
  return `Upcoming on ${NAME[l.platform]}`;
}

const fieldsOf = (l: Listing | undefined, fallback: string): ListingFields => ({
  title: l?.title ?? fallback, description: l?.description ?? '', privacy: l?.privacy ?? 'public', madeForKids: l?.madeForKids ?? false,
});

function YoutubeExtras({ f, set }: { f: ListingFields; set: (f: ListingFields) => void }) {
  return (
    <>
      <label className="block text-[13px] text-[#6B6F76]">Description
        <textarea value={f.description} onChange={(e) => set({ ...f, description: e.target.value })} rows={3} maxLength={5000} className={`${FIELD} mt-1`} />
      </label>
      <div className="flex flex-wrap items-center gap-4">
        <div role="radiogroup" aria-label="Who can watch" className={SEGMENTED}>
          {(['public', 'unlisted', 'private'] as Privacy[]).map((p) => (
            <button key={p} type="button" role="radio" aria-checked={f.privacy === p} onClick={() => set({ ...f, privacy: p })} className={`${SEGMENT} capitalize`}>{p}</button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" className={CHECKBOX} checked={f.madeForKids} onChange={(e) => set({ ...f, madeForKids: e.target.checked })} /> Made for kids</label>
      </div>
    </>
  );
}

function ListingCard({ sessionId, c, l, fallback, onChange }: { sessionId: string; c: Candidate; l: Listing | undefined; fallback: string; onChange: (l: Listing) => void }) {
  const [f, setF] = useState<ListingFields>(fieldsOf(l, fallback));
  const [busy, setBusy] = useState<'save' | 'remove' | 'thumb' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const live = l && l.state !== 'cancelled';
  const run = async (what: 'save' | 'remove' | 'thumb', fn: () => Promise<Listing | string>) => {
    setBusy(what); setErr(null);
    const r = await fn();
    if (typeof r === 'string') setErr(r); else onChange(r);
    setBusy(null);
  };
  return (
    <li data-testid={`listing-${c.platform}`} className="rounded-[20px] border-2 border-black bg-white p-5 shadow-[0_4px_0_0_#000]">
      <div className="flex flex-wrap items-center gap-3">
        <PlatformMark platform={c.platform} className="h-8 w-8" />
        <p className="text-[15px] font-semibold">{c.accountName ?? NAME[c.platform]}</p>
        <span className="text-[13px] text-[#6B6F76]">{c.setupName}{c.label ? ` · ${c.label}` : ''}</span>
        <span data-testid="listing-state" className={`${CHIP} ml-auto`}>{stateChip(l)}</span>
      </div>
      {!c.setUp ? <p className="mt-3 text-[14px] text-[#4A4E55]">Listing on {NAME[c.platform]} ahead of time is coming soon to Cue. A stream key still works.</p> : (
        <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); void run('save', () => saveListing(sessionId, c, f)); }}>
          <label className="block text-[13px] text-[#6B6F76]">Title
            <input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={c.platform === 'youtube' ? 100 : 140} className={`${FIELD} mt-1`} />
          </label>
          {c.platform === 'youtube' ? <YoutubeExtras f={f} set={setF} /> : <p className="text-[13px] text-[#6B6F76]">Twitch schedules carry a title and time. The category comes from the setup.</p>}
          {(l?.error || err) && <p role="alert" className="flex items-start gap-2 rounded-[12px] bg-[#FFF1EE] px-3 py-2 text-[14px] text-[#C42A14]"><AlertTriangle size={14} className="mt-0.5 shrink-0" />{err ?? l?.error}</p>}
          {l?.note && <p role="status" className="rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[13px]">{l.note}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={busy !== null} className={BTN_PRIMARY}>{busy === 'save' && <Loader2 size={15} className="animate-spin" />} {live ? 'Update listing' : 'Save listing'}</button>
            {c.platform === 'youtube' && live && (
              <label className={`${BTN_SECONDARY} cursor-pointer`}>
                {busy === 'thumb' ? <Loader2 size={15} className="animate-spin" /> : <ImageUp size={15} />} {l?.hasThumbnail ? 'Change thumbnail' : 'Add thumbnail'}
                <input type="file" accept="image/jpeg,image/png" className="sr-only" onChange={(e) => { const file = e.target.files?.[0]; if (file) void run('thumb', () => uploadThumbnail(sessionId, c.destinationId, file)); e.target.value = ''; }} />
              </label>
            )}
            {l?.watchUrl && live && <a href={l.watchUrl} target="_blank" rel="noreferrer" className={BTN_SECONDARY}><ExternalLink size={15} /> View on {NAME[c.platform]}</a>}
            {live && <button type="button" disabled={busy !== null} onClick={() => void run('remove', () => removeListing(sessionId, c.destinationId))} className={`ml-auto rounded-full px-4 py-2.5 text-[14px] font-medium text-[#C42A14] hover:bg-[#FFF1EE] ${FOCUS}`}>Remove from {NAME[c.platform]}</button>}
          </div>
        </form>
      )}
    </li>
  );
}

function Empty() {
  return (
    <section className="rounded-[20px] border-2 border-dashed border-[#C9CDD2] p-8 text-center">
      <p className="font-tape-display text-[24px] font-medium">No signed-in destinations yet</p>
      <p className="mx-auto mt-2 max-w-md text-[16px] text-[#4A4E55]">Add YouTube or Twitch to a setup by signing in, then come back to list this show ahead of time.</p>
      <Link href="/dashboard/setups" className={`mx-auto mt-5 ${BTN_PRIMARY}`}>Open Setups</Link>
    </section>
  );
}

export function StreamListings({ sessionId }: { sessionId: string }) {
  const { data, error, loading, retry, setData } = useApiData<ListingsView>(`listings:${sessionId}`, () => loadListings(sessionId));
  const put = (l: Listing) => { if (data) setData({ ...data, listings: [...data.listings.filter((x) => x.destinationId !== l.destinationId), l] }); };
  const when = data?.session.startAt ? new Date(data.session.startAt).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : null;
  return (
    <div className={`${tapeFontVars} min-h-dvh bg-white font-tape text-black antialiased`}>
      <AppBar current="today" />
      <main className="mx-auto max-w-[880px] space-y-6 px-5 pb-20 pt-8 sm:px-8 sm:pt-12">
        <div>
          <Link href="/dashboard/schedule" className={`inline-flex items-center gap-1.5 rounded text-[14px] text-[#4A4E55] hover:text-black ${FOCUS}`}><ArrowLeft size={15} /> Bookings</Link>
          <h1 className="mt-2 font-tape-display text-[40px] font-medium leading-none sm:text-[48px]">{data?.session.name ?? 'Stream listings'}</h1>
          <p className="mt-3 text-[16px] text-[#4A4E55]">Set the title, description, thumbnail and privacy for each destination. Saving puts the upcoming stream on the platform now{when ? `, for ${when}` : ''}; moving or cancelling the booking updates it.</p>
        </div>
        {data?.quota.message && <p role="status" data-testid="quota-note" className="flex items-start gap-2 rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[14px]"><AlertTriangle size={14} className="mt-0.5 shrink-0" />{data.quota.message}</p>}
        {loading && !data && <RowsSkeleton label="Loading listings" rows={2} />}
        {error && !data && <LoadFailed error={error} what="the listings" onRetry={retry} />}
        {data && data.session.status !== 'scheduled' && <p className="text-[15px] text-[#4A4E55]">This booking is not upcoming, so its listings cannot change.</p>}
        {data && !data.candidates.length && <Empty />}
        {data && data.candidates.length > 0 && (
          <ul className="space-y-4">
            {data.candidates.map((c) => <ListingCard key={c.destinationId} sessionId={sessionId} c={c} l={data.listings.find((l) => l.destinationId === c.destinationId)} fallback={data.session.name} onChange={put} />)}
          </ul>
        )}
      </main>
    </div>
  );
}
