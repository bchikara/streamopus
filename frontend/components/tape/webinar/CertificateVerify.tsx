'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { BadgeCheck, Ban, Download } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT, LIST_CARD } from '../ui';
import { EventShell } from './EventShell';
import { publicPdfUrl, verifyCertificate, type VerifiedCertificate } from './certApi';

/**
 * The public check for a certificate (/certificate/<code>), the Credly and
 * Accredible pattern: the answer first in one line (Verified or Revoked),
 * then only what the certificate itself says (name, event, date, issuer),
 * never an email address. Not found says how to check the code, with a box to
 * type it again.
 */

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap justify-between gap-2 px-5 py-3.5">
      <dt className="text-[14px] text-[#4A4E55]">{label}</dt>
      <dd className="text-right text-[15px] font-medium">{value}</dd>
    </div>
  );
}

function Found({ c }: { c: VerifiedCertificate }) {
  return (
    <div className="space-y-5">
      <p role="status" className={`flex items-center gap-2 text-[18px] font-semibold ${c.revoked ? 'text-[#FF3B1F]' : ''}`}>
        {c.revoked ? <Ban size={22} aria-hidden /> : <BadgeCheck size={22} aria-hidden />}
        {c.revoked ? 'This certificate was revoked by the host' : 'Verified certificate of attendance'}
      </p>
      <dl className={LIST_CARD}>
        <Detail label="Awarded to" value={c.name} />
        <Detail label="Event" value={c.event} />
        <Detail label="Date" value={c.date} />
        <Detail label="Watched" value={`${c.minutes} min`} />
        <Detail label="Issued by" value={c.issuer} />
        <Detail label="Code" value={c.code} />
      </dl>
      {!c.revoked && <a href={publicPdfUrl(c.code)} target="_blank" rel="noreferrer" className={BTN_PRIMARY}><Download size={16} /> Download PDF</a>}
    </div>
  );
}

function CheckAnother() {
  const router = useRouter();
  const [code, setCode] = useState('');
  const submit = (e: FormEvent) => { e.preventDefault(); if (code.trim()) router.push(`/certificate/${encodeURIComponent(code.trim())}`); };
  return (
    <form onSubmit={submit} className="mt-6 flex flex-wrap gap-2">
      <input aria-label="Certificate code" placeholder="CUE-XXXX-XXXX-XXXX" value={code} onChange={(e) => setCode(e.target.value)} className={`${INPUT} max-w-[280px] font-mono`} />
      <button type="submit" className={BTN_SECONDARY}>Check</button>
    </form>
  );
}

export function CertificateVerify({ code }: { code: string }) {
  const { data, error, loading, retry } = useApiData<VerifiedCertificate>(`certificate:${code}`, () => verifyCertificate(code));
  return (
    <EventShell title="Certificate check">
      {loading && <div aria-busy className="h-64 animate-pulse rounded-[20px] bg-[#F6F7F8]" />}
      {data && <Found c={data} />}
      {!data && error && <LoadFailed error={error} what="this certificate" onRetry={retry} missing="No certificate has this code. Check it against the PDF: it reads CUE- then three groups of four." />}
      {!loading && <CheckAnother />}
    </EventShell>
  );
}
