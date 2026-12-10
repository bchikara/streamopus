'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { comingSoonLine } from '@/lib/availability';
import { AvailabilityChip } from '../states/Availability';
import { BTN_SECONDARY, INPUT, LIST_CARD } from '../ui';
import { connectKey, connectUrl, disconnectVendor, type CrmVendor, type VendorView } from './crmApi';

/**
 * The three CRMs as one list (Linear's integrations list and Stripe's
 * connected-account badges: one status word per row, the next step as the
 * only button; Buffer: what Cue has not turned on yet reads "Coming soon"
 * with nothing to press). Picking one is a radio; connecting is HubSpot's or
 * Salesforce's own sign-in page, or a Mailchimp API key pasted in place.
 */

const DOES: Record<CrmVendor, string> = {
  hubspot: 'Contacts with status, webinar name and live minutes.',
  salesforce: 'Leads (source Webinar) with the status in Description.',
  mailchimp: 'Audience members tagged with the webinar and status.',
};

function KeyForm({ v, onDone }: { v: VendorView; onDone: () => void }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const go = async () => {
    setBusy(true); setNote(null);
    const r = await connectKey(v.vendor, key.trim()).catch(() => 'Could not reach Cue. Try again.');
    setBusy(false);
    if (typeof r === 'string') setNote(r); else { setKey(''); onDone(); }
  };
  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap gap-2">
        <input type="password" autoComplete="off" aria-label={`${v.name} API key`} placeholder="API key, ends like -us21" value={key} onChange={(e) => setKey(e.target.value)} className={`${INPUT} max-w-[340px]`} />
        <button type="button" disabled={busy || !key.trim()} onClick={() => void go()} className={BTN_SECONDARY}>{busy && <Loader2 size={15} className="animate-spin" />} Connect</button>
      </div>
      <p className="text-[13px] text-[#4A4E55]">In Mailchimp: Profile, Extras, API keys. Cue keeps it encrypted and never shows it again.</p>
      {note && <p role="alert" className="text-[14px] text-[#C42A14]">{note}</p>}
    </div>
  );
}

function VendorRow({ v, picked, sessionId, onPick, onChanged }: { v: VendorView; picked: boolean; sessionId: string; onPick: () => void; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const soon = v.state !== 'ready';
  const lost = v.connection?.status === 'reconnect';
  const signIn = async () => {
    setBusy(true); setNote(null);
    const r = await connectUrl(v.vendor, sessionId).catch(() => 'Could not reach Cue. Try again.');
    if (typeof r === 'string') { setNote(r); setBusy(false); return; }
    window.location.assign(r.url);
  };
  const drop = async () => {
    setBusy(true);
    const r = await disconnectVendor(v.vendor).catch(() => 'Could not reach Cue. Try again.');
    setBusy(false);
    if (r !== true) setNote(r); else onChanged();
  };
  return (
    <li data-testid={`crm-${v.vendor}`} className="p-4">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex flex-1 items-center gap-3">
          <input type="radio" name="crm-vendor" checked={picked} disabled={soon} onChange={onPick} className="h-4 w-4 accent-black" />
          <span><span className="text-[15px] font-semibold">{v.name}</span> <span className="block text-[13px] text-[#4A4E55]">{soon ? comingSoonLine(`${v.name} sync`) : DOES[v.vendor]}</span></span>
        </label>
        {soon ? <AvailabilityChip state="soon" />
          : v.connection ? <AvailabilityChip state={lost ? 'connect' : 'ready'} label={lost ? 'Reconnect' : `Connected: ${v.connection.accountName}`} />
          : <AvailabilityChip state="connect" />}
        {!soon && v.auth === 'oauth' && (!v.connection || lost) && <button type="button" disabled={busy} onClick={() => void signIn()} className={BTN_SECONDARY}>{busy && <Loader2 size={15} className="animate-spin" />} {lost ? 'Reconnect' : 'Connect'}</button>}
        {v.connection && !lost && <button type="button" disabled={busy} onClick={() => void drop()} className={BTN_SECONDARY}>Disconnect</button>}
      </div>
      {!soon && v.auth === 'api-key' && (!v.connection || lost) && <KeyForm v={v} onDone={onChanged} />}
      {lost && v.connection?.lastError && <p className="mt-2 text-[14px] text-[#4A4E55]">{v.connection.lastError}</p>}
      {note && <p role="alert" className="mt-2 text-[14px] text-[#C42A14]">{note}</p>}
    </li>
  );
}

export function CrmVendors({ vendors, picked, sessionId, onPick, onChanged }: { vendors: VendorView[]; picked: CrmVendor | null; sessionId: string; onPick: (v: CrmVendor | null) => void; onChanged: () => void }) {
  return (
    <ul className={LIST_CARD} aria-label="CRMs">
      {vendors.map((v) => <VendorRow key={v.vendor} v={v} picked={picked === v.vendor} sessionId={sessionId} onPick={() => onPick(v.vendor)} onChanged={onChanged} />)}
      <li className="p-4">
        <label className="flex items-center gap-3 text-[15px]"><input type="radio" name="crm-vendor" checked={picked === null} onChange={() => onPick(null)} className="h-4 w-4 accent-black" /> No CRM</label>
      </li>
    </ul>
  );
}
