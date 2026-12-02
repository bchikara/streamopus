'use client';

import { useEffect, useState } from 'react';
import { ExternalLink, Loader2 } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { LinesSkeleton } from '../states/Skeleton';
import { BTN_PRIMARY, BTN_SECONDARY, CHIP, INPUT } from '../ui';
import { Group, Row } from './parts';
import { loadPayouts, startOnboarding, type PayoutStatus } from '../webinar/ticketApi';
import { AVAILABILITY_LABEL, comingSoonLine } from '@/lib/availability';

/**
 * Settings > Get paid (Crowdcast and Luma "Connect Stripe", Gumroad payouts):
 * one row that says where the account stands and offers the one next step:
 * Connect Stripe, Finish setup, or Open Stripe. Identity, bank and tax details
 * are entered on Stripe's own pages, never in Cue. Coming back from Stripe
 * re-reads the account once; the status chip is the only feedback (no modal).
 */

const COUNTRIES: Array<[string, string]> = [
  ['US', 'United States'], ['GB', 'United Kingdom'], ['CA', 'Canada'], ['AU', 'Australia'], ['IE', 'Ireland'], ['DE', 'Germany'],
  ['FR', 'France'], ['NL', 'Netherlands'], ['ES', 'Spain'], ['IT', 'Italy'], ['SE', 'Sweden'], ['NZ', 'New Zealand'], ['SG', 'Singapore'], ['IN', 'India'],
];

function guessCountry(): string {
  try {
    const region = new Intl.Locale(navigator.language).maximize().region ?? '';
    return COUNTRIES.some(([c]) => c === region) ? region : 'US';
  } catch { return 'US'; }
}

function statusLine(p: PayoutStatus): { chip: string; hint: string } {
  if (!p.connected) return { chip: 'Not connected', hint: 'Connect a Stripe account to sell webinar tickets and replays. Money goes straight to your Stripe balance.' };
  if (p.ready) return { chip: 'Ready to sell', hint: `Ticket money goes to your Stripe account. Cue keeps ${p.feePercent}% of each ticket; Stripe's card fee comes out of your payout.` };
  if (p.status === 'rejected' || p.status === 'unsupported') return { chip: 'Not available', hint: 'Stripe cannot take payments for this account. Open Stripe to see why.' };
  return { chip: p.requirementsDue ? 'Needs details' : 'Being checked', hint: p.requirementsDue ? 'Stripe needs a few more details before you can sell.' : 'Stripe is checking your details. This usually takes a few minutes.' };
}

function Connect({ p }: { p: PayoutStatus }) {
  const [country, setCountry] = useState('US');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { setCountry(guessCountry()); }, []);
  const go = async () => {
    setBusy(true); setNote(null);
    const r = await startOnboarding(country).catch(() => ({ message: 'Could not reach Cue. Try again.' }));
    if ('url' in r) { window.location.assign(r.url); return; }
    setNote(r.message); setBusy(false);
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {!p.connected && (
        <select aria-label="Country of your business" value={country} onChange={(e) => setCountry(e.target.value)} className={`${INPUT} w-auto`}>
          {COUNTRIES.map(([c, name]) => <option key={c} value={c}>{name}</option>)}
        </select>
      )}
      <button type="button" disabled={busy} onClick={() => void go()} className={p.connected ? BTN_SECONDARY : BTN_PRIMARY}>
        {busy && <Loader2 size={15} className="animate-spin" />} {!p.connected ? 'Connect Stripe' : p.ready ? 'Update details' : 'Finish setup'}
      </button>
      {note && <p role="status" className="w-full text-[14px] text-[#C42A14]">{note}</p>}
    </div>
  );
}

export function PayoutsSection() {
  const params = useSearchParams();
  const back = params.get('stripe') !== null;
  const { data, error, loading, retry } = useApiData<PayoutStatus>(`payouts:${back ? 'fresh' : 'cached'}`, () => loadPayouts(back));
  if (loading) return <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading your payout account" lines={2} /></div>;
  if (!data) return error ? <LoadFailed error={error} what="your payout account" onRetry={retry} /> : null;
  if (!data.setUp) return <Group><Row title="Selling tickets" hint={comingSoonLine('Selling tickets')}><span className={CHIP}>{AVAILABILITY_LABEL.soon}</span></Row></Group>;
  const s = statusLine(data);
  return (
    <div className="space-y-6">
      <Group>
        <Row title="Stripe account" hint={s.hint}><span className={CHIP}>{s.chip}</span></Row>
        <Row title={data.connected ? 'Your details' : 'Connect'} hint={data.connected ? 'Change your bank account or business details on Stripe.' : 'You will add your bank and identity details on Stripe. It takes about five minutes.'}><Connect p={data} /></Row>
        {data.connected && (
          <Row title="Payouts, refunds and disputes" hint="See every payment, refund a buyer, answer a chargeback and change when you get paid in your own Stripe Dashboard.">
            <a href="https://dashboard.stripe.com" target="_blank" rel="noreferrer" className={BTN_SECONDARY}><ExternalLink size={15} /> Open Stripe</a>
          </Row>
        )}
      </Group>
      <p className="max-w-[640px] text-[14px] text-[#4A4E55]">You sell as yourself: buyers see your name on the receipt, and you are responsible for tax on your sales and for your refund rule. Set a price on any webinar in its Registration settings.</p>
    </div>
  );
}
