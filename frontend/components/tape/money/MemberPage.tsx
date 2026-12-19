'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CreditCard, Loader2, Play } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { BTN_EQUAL_SM, BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, LIST_CARD } from '../ui';
import { EventShell, Notice } from '../webinar/EventShell';
import { loadMember, memberAction, memberKeyFor, memberPortal, memberWatch, type MemberView } from '@/lib/money/api';

/**
 * A member's own page (/members/<key>), Patreon's membership page with the
 * traps taken out, as the user-needs report asks (one-click cancel, clear
 * renewals, no surprise charges): one line says what they pay and when it
 * renews; Cancel is one click, as easy to find as anything else, and the
 * answer is in place ("Cancelled. Access until Jan 10. No more charges.")
 * with Keep to undo. Card and receipts open Stripe's portal. Members-only
 * shows are listed with Watch, which opens the member's own watch link.
 */

const day = (ms: number | null) => (ms ? new Date(ms).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }) : '');

function statusLine(m: MemberView): string {
  if (m.status === 'pending') return 'Confirming your payment with Stripe. This page updates by itself.';
  if (m.status === 'canceled' || m.status === 'expired') return 'This membership has ended. Nothing more will be charged.';
  if (m.ending) return `Cancelled. You keep access until ${day(m.renews)}. You will not be charged again.`;
  if (m.status === 'past_due') return 'Your last payment did not go through. Stripe will try again; update your card to keep access.';
  return `${m.price}. Renews on ${day(m.renews)}. Cancel any time; you keep access to the end of the month you paid for.`;
}

function Actions({ k, m, onChange }: { k: string; m: MemberView; onChange: (m: MemberView) => void }) {
  const [busy, setBusy] = useState<'cancel' | 'keep' | 'portal' | null>(null);
  const [note, setNote] = useState('');
  const act = async (a: 'cancel' | 'keep') => {
    setBusy(a); setNote('');
    const r = await memberAction(k, a).catch(() => ({ ok: false as const, message: 'Could not reach Cue. Try again.' }));
    if (r.ok) onChange(r.value); else setNote(r.message);
    setBusy(null);
  };
  const portal = async () => {
    setBusy('portal'); setNote('');
    const r = await memberPortal(k).catch(() => ({ ok: false as const, message: 'Could not reach Cue. Try again.' }));
    if (r.ok) { window.location.assign(r.value); return; }
    setNote(r.message); setBusy(null);
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {m.canCancel && !m.ending && <button type="button" disabled={busy !== null} onClick={() => void act('cancel')} className={BTN_EQUAL_SM} data-member-cancel>{busy === 'cancel' && <Loader2 size={14} className="animate-spin" />} Cancel membership</button>}
      {m.canCancel && m.ending && <button type="button" disabled={busy !== null} onClick={() => void act('keep')} className={BTN_PRIMARY_SM} data-member-keep>{busy === 'keep' && <Loader2 size={14} className="animate-spin" />} Keep my membership</button>}
      {m.canPortal && <button type="button" disabled={busy !== null} onClick={() => void portal()} className={BTN_SECONDARY}><CreditCard size={15} aria-hidden /> Card and receipts</button>}
      {note && <p role="status" className="w-full text-[14px] text-[#C42A14]">{note}</p>}
    </div>
  );
}

function Shows({ k, m }: { k: string; m: MemberView }) {
  const router = useRouter();
  const [note, setNote] = useState('');
  if (!m.access) return null;
  const watch = async (publicId: string) => {
    setNote('');
    const r = await memberWatch(k, publicId).catch(() => ({ ok: false as const, message: 'Could not reach Cue. Try again.' }));
    if (r.ok) { const u = new URL(r.value); router.push(u.pathname); } else setNote(r.message);
  };
  return (
    <section aria-label="Members-only shows" className="mt-8 space-y-3">
      <h2 className="font-tape-display text-[22px] font-medium">Members-only shows</h2>
      {m.shows.length === 0 ? <p className="text-[15px] text-[#4A4E55]">Nothing yet. New members-only shows and replays appear here.</p> : (
        <ul className={LIST_CARD}>
          {m.shows.map((s) => (
            <li key={s.publicId} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4" data-member-show={s.title}>
              <div className="min-w-0">
                <p className="text-[15px] font-medium">{s.title}</p>
                <p className="text-[13px] text-[#4A4E55]">{new Date(s.start).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}{s.replay ? ' · replay' : ''}</p>
              </div>
              <button type="button" onClick={() => void watch(s.publicId)} className={BTN_SECONDARY}><Play size={15} aria-hidden /> Watch</button>
            </li>
          ))}
        </ul>
      )}
      {note && <p role="status" className="text-[14px] text-[#C42A14]">{note}</p>}
    </section>
  );
}

export function MemberPage({ memberKey }: { memberKey: string }) {
  const { data, error, loading, retry } = useApiData<MemberView>(`member:${memberKey.slice(0, 8)}`, () => loadMember(memberKey));
  const [m, setM] = useState<MemberView | null>(null);
  useEffect(() => { if (data) setM(data); }, [data]);
  // Back from Stripe before its confirmation arrived: look again shortly.
  useEffect(() => {
    if (m?.status !== 'pending') return;
    const t = setTimeout(() => { void loadMember(memberKey).then(setM).catch(() => undefined); }, 2000);
    return () => clearTimeout(t);
  }, [m, memberKey]);
  if (loading && !m) return <EventShell><div aria-busy className="h-48 animate-pulse rounded-[20px] bg-[#F6F7F8]" /></EventShell>;
  if (!m) return <EventShell>{error && <LoadFailed error={error} what="your member page" onRetry={retry} missing="This member link does not work. Use the latest email about your membership." />}</EventShell>;
  return (
    <EventShell title={`Your membership of ${m.creator}`}>
      <section aria-live="polite" className="space-y-4 rounded-[20px] border-2 border-black bg-white p-5 shadow-[0_4px_0_0_#000]">
        <div className="flex flex-wrap items-center gap-2"><p className="text-[18px] font-semibold">{m.tier}</p><span className={CHIP} data-member-status>{m.status === 'pending' ? 'Confirming' : m.ending ? 'Ends soon' : m.access ? 'Active' : 'Ended'}</span></div>
        <p className="text-[16px]" data-member-line>{statusLine(m)}</p>
        <Actions k={memberKey} m={m} onChange={setM} />
      </section>
      <Shows k={memberKey} m={m} />
      {m.creatorPage && <p className="mt-8 text-[14px]"><a href={m.creatorPage} className="underline">{m.creator}&apos;s page</a></p>}
    </EventShell>
  );
}

/** Back from Stripe after joining: this browser kept the member key, so open the member page; else the email has it. */
export function MemberWelcome({ creator }: { creator: string }) {
  const router = useRouter();
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    const key = creator ? memberKeyFor(creator) : null;
    if (key) router.replace(`/members/${key}`); else setMissing(true);
  }, [creator, router]);
  return <EventShell title="Welcome">{missing ? <Notice title="You're in" body="Your member page link is in your email. It opens members-only shows and lets you cancel in one click." /> : <div aria-busy className="h-24 animate-pulse rounded-[20px] bg-[#F6F7F8]" />}</EventShell>;
}
