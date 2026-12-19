'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check, Copy } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { loadReferrals, setBadgeOff, type ReferralsView } from '@/lib/growth/api';
import { LoadFailed } from '../states/LoadFailed';
import { LinesSkeleton } from '../states/Skeleton';
import { BTN_SECONDARY, INPUT } from '../ui';
import { Group, Row, Switch } from './parts';

/**
 * Settings > Referrals (gap-growth-loops). Dropbox's and Riverside's referral
 * page: the link with one Copy button, three plain counts (invited, signed
 * up, started a paid plan), what the reward is (or that it is not set yet,
 * never a promise), and the last few referrals by state, without names. The
 * "Made with Cue" switch sits here too: paid plans can turn it off; on the
 * trial and when read-only the row says why it stays.
 */

const VIA: Record<string, string> = { link: 'your link', badge: 'Made with Cue', 'guest-end': 'a show they joined' };
const STATE: Record<string, string> = { pending: 'Confirming their email', 'signed-up': 'Signed up', converted: 'Started a paid plan', refused: 'Not counted' };
const REASON: Record<string, string> = { self: 'your own account', 'same-domain': 'same company address', 'same-mailbox': 'same mailbox', 'same-card': 'same payment card', refund: 'refunded', 'refund-after-reward': 'refunded' };

function CopyLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); }
  };
  return (
    <div className="flex flex-wrap gap-2">
      <input readOnly value={link} aria-label="Your referral link" data-testid="referral-link" className={`${INPUT} min-w-0 flex-1 font-mono text-[13px]`} onFocus={(e) => e.currentTarget.select()} />
      <button type="button" onClick={() => void copy()} className={BTN_SECONDARY}>{copied ? <><Check size={15} /> Copied</> : <><Copy size={15} /> Copy</>}</button>
    </div>
  );
}

function Counts({ v }: { v: ReferralsView }) {
  const items = [['Invited', v.counts.invited], ['Signed up', v.counts.signedUp], ['Started a paid plan', v.counts.converted]] as const;
  return (
    <dl className="grid grid-cols-3 gap-2" data-testid="referral-counts">
      {items.map(([label, n]) => (
        <div key={label} className="rounded-[16px] bg-[#F6F7F8] px-4 py-3">
          <dt className="text-[13px] text-[#4A4E55]">{label}</dt>
          <dd className="font-tape-display text-[28px] font-medium tabular-nums">{n}</dd>
        </div>
      ))}
    </dl>
  );
}

function BadgeRow({ v, onChanged }: { v: ReferralsView; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const change = async (show: boolean) => {
    setBusy(true); setNote('');
    const r = await setBadgeOff(!show).catch(() => 'Could not change it. Try again.');
    if (r !== true) setNote(r); else onChanged();
    setBusy(false);
  };
  const hint = v.badge.canHide
    ? 'A small mark at the foot of your registration, watch and replay pages, a short end card on exports, and a line in podcast episode notes. It links to Cue with your referral code.'
    : `Shown on the ${v.badge.plan} plan: at the foot of your public pages, a short end card on exports, and a line in podcast episode notes. Paid plans can turn it off.`;
  return (
    <Row title="Made with Cue badge" hint={hint}>
      <div className="flex items-center gap-3">
        {!v.badge.canHide && <Link href="/dashboard/settings?s=plan" className="text-[14px] font-medium underline underline-offset-2">See plans</Link>}
        <Switch label="Show Made with Cue" on={!v.badge.off || !v.badge.canHide} disabled={busy || !v.badge.canHide} onChange={(on) => void change(on)} />
      </div>
      {note && <p role="status" className="mt-2 text-[14px] text-[#4A4E55]">{note}</p>}
    </Row>
  );
}

export function ReferralsSection() {
  const { data: v, error, loading, retry } = useApiData<ReferralsView>('referrals', loadReferrals);
  if (!v) {
    if (error) return <LoadFailed error={error} what="your referrals" onRetry={retry} />;
    return loading ? <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading your referrals" lines={4} /></div> : null;
  }
  return (
    <div className="space-y-8">
      <Group>
        <Row stack title="Your referral link" hint="Anyone who opens it and makes an account within 30 days counts as yours. The first link they opened is the one that counts."><CopyLink link={v.link} /></Row>
        <Row stack title="How it is going"><Counts v={v} /></Row>
        <Row title="Reward" hint={v.reward.text}><span className="text-[14px] text-[#4A4E55]">{v.reward.granted ? `${v.reward.granted} granted` : ''}</span></Row>
        <BadgeRow v={v} onChanged={retry} />
      </Group>
      {v.recent.length > 0 && (
        <Group title="Recent">
          {v.recent.map((r, i) => (
            <div key={`${r.at}-${i}`} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-[14px]">
              <span>{r.reason === 'needs-review' && r.status === 'signed-up' ? 'Paid, payment being checked' : STATE[r.status] ?? r.status}{r.status === 'refused' && r.reason ? ` (${REASON[r.reason] ?? 'not allowed'})` : ''}</span>
              <span className="text-[#4A4E55]">via {VIA[r.via] ?? r.via} · {new Date(r.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
            </div>
          ))}
        </Group>
      )}
    </div>
  );
}
