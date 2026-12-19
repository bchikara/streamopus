'use client';

import { useId, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Heart, Loader2 } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT } from '../ui';
import { EventShell, Notice } from '../webinar/EventShell';
import { TipDialog } from './TipDialog';
import { MemberLinkForm } from './MemberLinkForm';
import { loadCreatorPage, rememberMemberKey, startJoin, type CreatorPage, type PublicTier } from '@/lib/money/api';

/**
 * A creator's support page (/tip/<id>): Ko-fi and Buy Me a Coffee's one page
 * with a tip button, and Patreon's tiers as cards (price a month, perks in
 * the creator's words, one Join each). Joining asks only for an email (the
 * member page link goes there) and pays on Stripe; the price shown is the
 * price charged, monthly, cancel any time in one click, said before paying.
 * The podcast feed and the watch pages link here.
 */

function JoinDialog({ tier, publicId, onClose }: { tier: PublicTier | null; publicId: string; onClose: () => void }) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const ids = useId();
  const go = async () => {
    if (!tier) return;
    setBusy(true); setNote('');
    const r = await startJoin(publicId, { tierId: tier.id, email: email.trim(), name: name.trim() }).catch(() => ({ ok: false as const, message: 'Could not reach Cue. Try again.' }));
    if (r.ok) { rememberMemberKey(publicId, r.value.key); window.location.assign(r.value.url); return; }
    setNote(r.message); setBusy(false);
  };
  return (
    <Modal open={Boolean(tier)} onClose={onClose} title={tier ? `Join ${tier.name}` : 'Join'} description={tier ? `${tier.priceText} a month, plus any tax. Renews monthly until you cancel; cancel in one click from your member page and keep access to the end of the month you paid for.` : undefined} maxWidth="max-w-md">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void go(); }} data-join-form>
        <label htmlFor={`${ids}-e`} className="block text-[14px] font-medium">Email</label>
        <input id={`${ids}-e`} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={INPUT} autoComplete="email" />
        <label htmlFor={`${ids}-n`} className="block text-[14px] font-medium">Name <span className="font-normal text-[#4A4E55]">(optional, shown in chat)</span></label>
        <input id={`${ids}-n`} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} className={INPUT} autoComplete="name" />
        <p className="text-[13px] text-[#4A4E55]">We email your member page link to this address. You pay on Stripe.</p>
        {note && <p role="status" className="text-[14px] text-[#C42A14]">{note}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={BTN_SECONDARY}>Cancel</button>
          <button type="submit" disabled={busy} className={BTN_PRIMARY}>{busy && <Loader2 size={15} className="animate-spin" />} Continue to payment</button>
        </div>
      </form>
    </Modal>
  );
}

function Tiers({ page }: { page: CreatorPage }) {
  const [joining, setJoining] = useState<PublicTier | null>(null);
  return (
    <section id="members" aria-label="Memberships" className="space-y-3">
      <h2 className="font-tape-display text-[24px] font-medium">Become a member</h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {page.members.tiers.map((t) => (
          <li key={t.id} className="flex flex-col gap-2 rounded-[20px] border-2 border-black bg-white p-5 shadow-[0_4px_0_0_#000]" data-tier={t.name}>
            <p className="text-[18px] font-semibold">{t.name}</p>
            <p className="text-[15px]"><span className="font-semibold">{t.priceText}</span> a month</p>
            {t.perks && <p className="whitespace-pre-line text-[14px] text-[#2B2E33]">{t.perks}</p>}
            <button type="button" onClick={() => setJoining(t)} className={`${BTN_PRIMARY} mt-auto`}>Join</button>
          </li>
        ))}
      </ul>
      <JoinDialog tier={joining} publicId={page.publicId} onClose={() => setJoining(null)} />
      <MemberLinkForm where={{ creator: page.publicId }} />
    </section>
  );
}

function Returned() {
  const q = useSearchParams();
  if (q.get('tip') === 'thanks') return <div role="status" className="mb-6"><Notice title="Thank you for the tip" body="Stripe emails your receipt. If you tipped during a show, it is on its way to the screen." /></div>;
  if (q.get('tip') === 'cancelled' || q.get('join') === 'cancelled') return <p role="status" className="mb-6 text-[15px] text-[#4A4E55]">Nothing was charged.</p>;
  return null;
}

export function CreatorPublicPage({ publicId }: { publicId: string }) {
  const { data: page, error, loading, retry } = useApiData<CreatorPage>(`creator:${publicId}`, () => loadCreatorPage(publicId));
  const [tipping, setTipping] = useState(false);
  if (loading) return <EventShell><div aria-busy className="h-64 animate-pulse rounded-[20px] bg-[#F6F7F8]" /></EventShell>;
  if (!page) return <EventShell>{error && <LoadFailed error={error} what="this page" onRetry={retry} missing="This page does not exist." />}</EventShell>;
  const tips = page.open && page.tips.on;
  const members = page.open && page.members.on;
  return (
    <EventShell title={`Support ${page.name}`} whiteLabel={page.whiteLabel}>
      <Returned />
      {!tips && !members && <Notice title="Not open right now" body={`${page.name} is not taking tips or members at the moment.`} />}
      {tips && (
        <section aria-label="Tip" className="mb-10 space-y-3 rounded-[20px] bg-[#F6F7F8] p-5">
          <p className="text-[16px]">Send {page.name} a one-time tip with a note. It goes straight to their Stripe account.</p>
          <button type="button" onClick={() => setTipping(true)} className={BTN_PRIMARY} data-tip-button><Heart size={16} aria-hidden /> Send a tip</button>
          <TipDialog open={tipping} onClose={() => setTipping(false)} publicId={page.publicId} host={page.name} source={{}} />
        </section>
      )}
      {members && <Tiers page={page} />}
    </EventShell>
  );
}
