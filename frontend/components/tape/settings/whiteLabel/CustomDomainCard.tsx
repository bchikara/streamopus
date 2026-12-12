'use client';

import { useState } from 'react';
import { CheckCircle2, CircleDashed, Loader2 } from 'lucide-react';
import { addDomain, removeDomain, verifyDomain, type Branding, type CustomDomain, type DnsRecord } from '@/lib/whiteLabel/api';
import { CopyField } from '../sso/SsoConnection';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, INPUT, LIST_CARD } from '../../ui';
import type { BrandingActions } from './WhiteLabelSection';

/**
 * Custom domain (adv-cdn-custom), Vercel's and Netlify's domain row: the
 * domain with one status, the two records to add as a Type/Name/Value list
 * with copy buttons, which of them the last check found, and "Check again"
 * in place. Not found yet is a calm line (DNS takes time), never red. Once
 * verified the records fold away and the row says where the pages live.
 */

function RecordRow({ r, found }: { r: DnsRecord; found: boolean | null }) {
  return (
    <div className="space-y-2 rounded-[14px] bg-[#F6F7F8] p-3" data-testid="domain-record" data-type={r.type}>
      <p className="flex items-center gap-2 text-[13px] font-semibold">
        {found ? <CheckCircle2 size={15} aria-hidden /> : <CircleDashed size={15} aria-hidden className="text-[#6B6F76]" />}
        {r.type} record{found === null ? '' : found ? ', found' : ', not found yet'}
      </p>
      <CopyField label="Name" value={r.name} />
      <CopyField label="Value" value={r.value} testId={`domain-${r.type.toLowerCase()}-value`} />
    </div>
  );
}

function DomainRow({ d, a }: { d: CustomDomain; a: BrandingActions }) {
  const found = (type: DnsRecord['type']) => (d.lastCheck ? (type === 'TXT' ? d.lastCheck.txt : d.lastCheck.cname) : null);
  return (
    <li className="space-y-3 px-5 py-4" data-testid="custom-domain" data-host={d.host}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[15px] font-medium">{d.host} <span className={CHIP} data-testid="custom-domain-status">{d.verified ? 'Live' : 'Waiting for DNS'}</span></p>
        <div className="flex flex-wrap items-center gap-2">
          {!d.verified && (
            <button type="button" className={BTN_PRIMARY_SM} disabled={a.busy} onClick={() => void a.act((p) => verifyDomain(a.ws, d.id, p))} data-testid="custom-domain-verify">
              {a.busy && <Loader2 size={14} className="animate-spin" aria-hidden />} Check again
            </button>
          )}
          <button type="button" className={BTN_SECONDARY} disabled={a.busy} onClick={() => void a.act((p) => removeDomain(a.ws, d.id, p))} data-testid="custom-domain-remove">Remove</button>
        </div>
      </div>
      {d.verified ? (
        <p className="text-[14px] text-[#4A4E55]">Your registration, watch, tip and member pages and the embed open on https://{d.host}, and emails to viewers link there. Removing it stops it at once.</p>
      ) : (
        <div className="space-y-2">
          <p className="text-[13px] text-[#4A4E55]">Add both records at your DNS provider, then press Check again. Changes can take up to an hour to show.{d.checkedAt ? ` Last checked ${new Date(d.checkedAt).toLocaleTimeString()}.` : ''}</p>
          {d.records.map((r) => <RecordRow key={r.type} r={r} found={found(r.type)} />)}
        </div>
      )}
    </li>
  );
}

export function CustomDomainCard({ s, a }: { s: Branding; a: BrandingActions }) {
  const [host, setHost] = useState('');
  const add = (e: React.FormEvent) => {
    e.preventDefault();
    if (!host.trim()) return;
    void a.act((p) => addDomain(a.ws, host.trim(), p)).then((ok) => { if (ok) setHost(''); });
  };
  return (
    <section className="space-y-3">
      <h3 className="text-[15px] font-semibold">Custom domain</h3>
      {!s.domainsOn && <p className="rounded-[20px] bg-[#F6F7F8] px-5 py-4 text-[15px] text-[#4A4E55]">Custom domains are coming soon to Cue.</p>}
      {s.domains.length > 0 && <ul className={LIST_CARD}>{s.domains.map((d) => <DomainRow key={d.id} d={d} a={a} />)}</ul>}
      {s.domainsOn && s.domains.length === 0 && (
        <form onSubmit={add} className="flex flex-wrap items-end gap-2">
          <label className="min-w-[220px] flex-1 space-y-1.5">
            <span className="text-[13px] font-medium">Your subdomain</span>
            <input className={INPUT} value={host} onChange={(e) => setHost(e.target.value)} placeholder="live.acme.com" disabled={!s.onPlan} data-testid="custom-domain-input" />
          </label>
          <button type="submit" className={BTN_SECONDARY} disabled={!s.onPlan || a.busy || !host.trim()} data-testid="custom-domain-add">
            {a.busy && <Loader2 size={14} className="animate-spin" aria-hidden />} Add domain
          </button>
        </form>
      )}
      <p className="text-[13px] text-[#4A4E55]">Only public pages are served on your domain. Signing in, settings and the studio stay on Cue.</p>
    </section>
  );
}
