'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { addDomain, removeDomain, setRequired, verifyDomain, type SsoDomain, type SsoState } from '@/lib/sso/api';
import { Switch } from '../parts';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, INPUT, LIST_CARD } from '../../ui';
import { CopyField } from './SsoConnection';
import type { SsoActions } from './SsoSection';

/**
 * Step 3: email domains, proved by a DNS TXT record (Slack's, Linear's and
 * Google Workspace's domain verification). Each unverified domain shows the
 * record to copy and a Verify button; DNS can lag, so "not found yet" is a
 * calm line, not an error. A verified domain gets "Require SSO" (GitHub's
 * enforcement), which also signs out that domain's other sign-ins.
 */

function DomainRow({ d, s, a }: { d: SsoDomain; s: SsoState; a: SsoActions }) {
  const on = Boolean(s.connection?.enabled);
  return (
    <li className="space-y-3 px-5 py-4" data-testid="sso-domain" data-domain={d.domain}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[15px] font-medium">{d.domain} <span className={CHIP}>{d.verified ? 'Verified' : 'Not verified'}</span></p>
        {s.canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            {!d.verified && <button type="button" className={BTN_PRIMARY_SM} disabled={a.busy} onClick={() => void a.act((p) => verifyDomain(a.ws, d.id, p))} data-testid="sso-verify">Verify</button>}
            <button type="button" className={BTN_SECONDARY} disabled={a.busy} onClick={() => void a.act((p) => removeDomain(a.ws, d.id, p))}>Remove</button>
          </div>
        )}
      </div>
      {!d.verified && (
        <div className="space-y-2 rounded-[14px] bg-[#F6F7F8] p-3">
          <p className="text-[13px] text-[#4A4E55]">Add this TXT record at your DNS provider, then press Verify. It can take up to an hour to show.</p>
          <CopyField label="Name" value={d.txt.name} />
          <CopyField label="Value" value={d.txt.value} testId="sso-txt-value" />
          {d.checkedAt && <p className="text-[13px] text-[#4A4E55]">Last checked {new Date(d.checkedAt).toLocaleTimeString()}.</p>}
        </div>
      )}
      {d.verified && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-[460px] text-[13px] text-[#4A4E55]">
            Require SSO for {d.domain}: password, email link, Google and GitHub sign-in stop working for these addresses, and their other sign-ins end. The owner keeps a password sign-in.
          </p>
          <Switch label={`Require SSO for ${d.domain}`} on={d.requireSso} disabled={!s.canEdit || a.busy || (!on && !d.requireSso)}
            onChange={(v) => void a.act((p) => setRequired(a.ws, d.id, v, p))} />
        </div>
      )}
    </li>
  );
}

export function SsoDomains({ s, a }: { s: SsoState; a: SsoActions }) {
  const [domain, setDomain] = useState('');
  const add = (e: React.FormEvent) => {
    e.preventDefault();
    if (!domain.trim()) return;
    void a.act((p) => addDomain(a.ws, domain.trim(), p)).then((ok) => { if (ok) setDomain(''); });
  };
  return (
    <div className="space-y-3">
      {s.domains.length > 0 && <ul className={LIST_CARD}>{s.domains.map((d) => <DomainRow key={d.id} d={d} s={s} a={a} />)}</ul>}
      {s.canEdit && (
        <form onSubmit={add} className="flex flex-wrap items-end gap-2">
          <label className="min-w-[220px] flex-1 space-y-1.5">
            <span className="text-[13px] font-medium">Email domain</span>
            <input className={INPUT} value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="acme.com" data-testid="sso-domain-input" />
          </label>
          <button type="submit" className={BTN_SECONDARY} disabled={a.busy || !domain.trim()} data-testid="sso-add-domain">
            {a.busy && <Loader2 size={14} className="animate-spin" aria-hidden />} Add domain
          </button>
        </form>
      )}
    </div>
  );
}
