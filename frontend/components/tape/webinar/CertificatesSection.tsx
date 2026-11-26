'use client';

import { useState } from 'react';
import { Award, Loader2 } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { BTN_PRIMARY, BTN_SECONDARY } from '../ui';
import { AttendanceTable } from './AttendanceTable';
import { CertificateDesigner } from './CertificateDesigner';
import { loadCertificates, saveDesign, type CertificatesData } from './certApi';

/**
 * Attendance certificates on the registration page: off by default with one
 * button to turn on (the same first-run card as registration itself), then
 * the designer and the attendance list. Turning off stops new certificates;
 * issued ones keep verifying until revoked.
 */

function TurnOn({ busy, onOn }: { busy: boolean; onOn: () => void }) {
  return (
    <section className="rounded-[20px] border-2 border-dashed border-[#C9CDD2] p-8 text-center">
      <Award size={28} aria-hidden className="mx-auto" />
      <p className="mt-2 font-tape-display text-[24px] font-medium">Certificates of attendance</p>
      <p className="mx-auto mt-2 max-w-md text-[16px] text-[#4A4E55]">Registrants who watch long enough get a branded PDF by email after the show, with a code anyone can check on a public page.</p>
      <button type="button" disabled={busy} onClick={onOn} className={`mx-auto mt-5 ${BTN_PRIMARY}`}>{busy && <Loader2 size={16} className="animate-spin" />} Turn on certificates</button>
    </section>
  );
}

export function CertificatesSection({ sessionId, title }: { sessionId: string; title: string }) {
  const { data, error, loading, retry, setData } = useApiData<CertificatesData>(`certificates:${sessionId}`, () => loadCertificates(sessionId), { pollMs: 60_000 });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const toggle = async (enabled: boolean) => {
    setBusy(true); setNote(null);
    const r = await saveDesign(sessionId, { enabled }).catch(() => 'Could not reach Cue. Try again.');
    if (typeof r === 'string') setNote(r); else setData((p) => { const cur = p as CertificatesData; return { ...cur, design: { ...cur.design, enabled: r.design.enabled }, rule: r.rule }; });
    setBusy(false);
  };
  if (loading) return <RowsSkeleton label="Loading certificates" rows={2} frame={false} />;
  if (!data) return error ? <LoadFailed error={error} what="certificates" onRetry={retry} compact /> : null;
  if (!data.design.enabled) return <><TurnOn busy={busy} onOn={() => void toggle(true)} />{note && <p role="status" className="text-[15px] text-[#4A4E55]">{note}</p>}</>;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-[15px] text-[#4A4E55]">Certificates are on. People who watch at least {data.rule.minMinutes} minutes get one.</p>
        <button type="button" disabled={busy} onClick={() => void toggle(false)} className={BTN_SECONDARY}>Turn off</button>
        {note && <p role="status" className="text-[14px] text-[#4A4E55]">{note}</p>}
      </div>
      <CertificateDesigner key={`${sessionId}`} sessionId={sessionId} data={data} onSaved={(design, rule) => setData((p) => ({ ...(p as CertificatesData), design, rule }))} />
      <section aria-label="Attendance" className="space-y-3">
        <h3 className="text-[16px] font-semibold">Attendance</h3>
        <AttendanceTable sessionId={sessionId} title={title} rows={data.rows} onRows={(rows) => setData((p) => ({ ...(p as CertificatesData), rows }))} onChanged={retry} />
      </section>
    </div>
  );
}
