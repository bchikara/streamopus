'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, Copy, ExternalLink, Loader2 } from 'lucide-react';
import { useSession } from '@/contexts/SessionContext';
import { useApiData } from '@/lib/net/useApiData';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { BTN_PRIMARY, BTN_SECONDARY, CHIP, FOCUS } from '../ui';
import { RegistrationSettings } from './RegistrationSettings';
import { RegistrantsTable } from './RegistrantsTable';
import { CertificatesSection } from './CertificatesSection';
import { AttendeeAnalytics } from './AttendeeAnalytics';
import { PageDesigner } from './PageDesigner';
import { CrmSection } from './CrmSection';
import { EmbedSection } from '../embed/EmbedSection';
import { loadSettings, saveSettings, type Choices, type WebinarSettings } from './api';

/**
 * Registration for one booking, for its host: the page link, open or close
 * (Luma's "Close registration", one press, takes effect at once), the
 * settings, and who registered. Reached from the booking's menu in Bookings.
 */

const STATE_CHIP: Record<WebinarSettings['state'], string> = { open: 'Open', closed: 'Closed', full: 'Full', ended: 'Show is over', cancelled: 'Cancelled' };

function LinkCard({ w, onToggle, busy }: { w: WebinarSettings; onToggle: () => void; busy: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = () => void navigator.clipboard.writeText(w.url).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2000); }).catch(() => undefined);
  const path = new URL(w.url).pathname;
  return (
    <section aria-label="Registration page" className="rounded-[20px] border-2 border-black bg-white p-5 shadow-[0_4px_0_0_#000] sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[15px] font-semibold">Registration</p>
        <span className={CHIP}>{STATE_CHIP[w.state]}</span>
        <span className="text-[14px] text-[#4A4E55]">{w.registered} registered{w.capacity ? ` of ${w.capacity}` : ''}</span>
      </div>
      <p className="mt-2 break-all font-mono text-[14px]">{w.url}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={copy} className={BTN_SECONDARY}>{copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Copied' : 'Copy link'}</button>
        <Link href={path} target="_blank" className={BTN_SECONDARY}><ExternalLink size={15} /> Open page</Link>
        <button type="button" disabled={busy} onClick={onToggle} className={BTN_SECONDARY}>{busy && <Loader2 size={15} className="animate-spin" />} {w.open ? 'Close registration' : 'Reopen registration'}</button>
      </div>
    </section>
  );
}

function TurnOn({ name, onOn }: { name: string; onOn: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <section className="rounded-[20px] border-2 border-dashed border-[#C9CDD2] p-8 text-center">
      <p className="font-tape-display text-[24px] font-medium">Let your audience register</p>
      <p className="mx-auto mt-2 max-w-md text-[16px] text-[#4A4E55]">{name} gets a public sign-up page. Registrants get a confirmation with their own watch link, reminders, a We&apos;re live email and the replay.</p>
      <button type="button" disabled={busy} onClick={() => { setBusy(true); void onOn().finally(() => setBusy(false)); }} className={`mx-auto mt-5 ${BTN_PRIMARY}`}>{busy && <Loader2 size={16} className="animate-spin" />} Turn on registration</button>
    </section>
  );
}

/** Back from HubSpot or Salesforce's sign-in (?crm=&connected=1 or &error=, #crm): say how it went and bring the CRM section into view. */
function useCrmReturn(ready: boolean): string | null {
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (!ready) return;
    const q = new URLSearchParams(window.location.search);
    const vendor = q.get('crm');
    if (vendor) setNote(q.get('connected') ? 'Connected. Pick the CRM below and save to start sending.' : (q.get('error') ?? '').slice(0, 300) || null);
    if (window.location.hash === '#crm') window.setTimeout(() => document.getElementById('crm')?.scrollIntoView({ block: 'start' }), 300);
  }, [ready]);
  return note;
}

export function RegistrationHost({ sessionId }: { sessionId: string }) {
  const { sessions } = useSession();
  const session = sessions.find((s) => s.id === sessionId);
  const { data, error, loading, retry, setData } = useApiData<{ webinar: WebinarSettings | null; choices: Choices }>(`webinar:${sessionId}`, () => loadSettings(sessionId));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const name = session?.name ?? 'This booking';
  const update = (webinar: WebinarSettings) => setData((p) => ({ choices: p?.choices ?? { brands: [], exports: [] }, webinar }));
  const save = async (patch: Record<string, unknown>) => {
    setBusy(true); setNote(null);
    const r = await saveSettings(sessionId, patch).catch(() => 'Could not reach Cue. Try again.');
    if (typeof r === 'string') setNote(r); else update(r);
    setBusy(false);
  };
  const w = data?.webinar ?? null;
  const crmNote = useCrmReturn(Boolean(w));
  return (
    <div className={`${tapeFontVars} min-h-dvh bg-white font-tape text-black antialiased`}>
      <AppBar current="today" />
      <main className="mx-auto max-w-[1200px] space-y-6 px-5 pb-20 pt-8 sm:px-8 sm:pt-12">
        <div>
          <Link href="/dashboard/schedule" className={`inline-flex items-center gap-1.5 rounded text-[14px] text-[#4A4E55] hover:text-black ${FOCUS}`}><ArrowLeft size={15} /> Bookings</Link>
          <h1 className="mt-2 font-tape-display text-[40px] font-medium leading-none sm:text-[48px]">{name}</h1>
        </div>
        {loading && <RowsSkeleton label="Loading registration" rows={3} frame={false} />}
        {!data && error && <LoadFailed error={error} what="registration" onRetry={retry} missing="This booking was not found." />}
        {note && <p role="status" className="text-[15px] text-[#4A4E55]">{note}</p>}
        {crmNote && <p role="status" className="text-[15px] text-[#4A4E55]">{crmNote}</p>}
        {data && !w && <TurnOn name={name} onOn={() => save({})} />}
        {data && w && (
          <>
            <LinkCard w={w} busy={busy} onToggle={() => void save({ open: !w.open })} />
            <section aria-label="Registration page" className="space-y-3">
              <h2 className="text-[18px] font-semibold">Registration page</h2>
              <PageDesigner key={`page-${w.publicId}`} sessionId={sessionId} settings={w} choices={data.choices} onSaved={update} />
            </section>
            <section id="crm" aria-label="CRM sync" className="scroll-mt-6 space-y-3">
              <h2 className="text-[18px] font-semibold">CRM sync</h2>
              <CrmSection sessionId={sessionId} fields={w.fields} />
            </section>
            <EmbedSection sessionId={sessionId} title={name} />
            <section aria-label="Registrants" className="space-y-3">
              <h2 className="text-[18px] font-semibold">Registrants</h2>
              <RegistrantsTable sessionId={sessionId} title={name} retentionDays={w.retentionDays} exported={Boolean(w.exportedAt)} onExported={() => update({ ...w, exportedAt: new Date().toISOString() })} />
            </section>
            <section aria-label="Attendee analytics" className="space-y-3">
              <h2 className="text-[18px] font-semibold">Attendees</h2>
              <AttendeeAnalytics sessionId={sessionId} title={name} />
            </section>
            <section aria-label="Certificates" className="space-y-3">
              <h2 className="text-[18px] font-semibold">Certificates</h2>
              <CertificatesSection sessionId={sessionId} title={name} />
            </section>
            <section aria-label="Settings" className="space-y-3">
              <h2 className="text-[18px] font-semibold">Settings</h2>
              <RegistrationSettings key={w.publicId} sessionId={sessionId} settings={w} choices={data.choices} onSaved={update} />
            </section>
          </>
        )}
      </main>
    </div>
  );
}
