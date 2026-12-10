'use client';

import { useEffect, useState } from 'react';
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { BTN_PRIMARY, BTN_SECONDARY, CHIP, INPUT, LIST_CARD } from '../ui';
import { CrmVendors } from './CrmVendors';
import { CrmContacts } from './CrmContacts';
import { loadCrm, loadLists, resendAll, retryContacts, saveCrm, type CrmView, type SyncChoices, type WebinarCrm } from './crmApi';
import type { WebinarField } from './api';

/**
 * CRM sync for one webinar (tracker web-branded-pages-crm). Livestorm and
 * Demio's integration pattern: pick the CRM, map each question to a CRM
 * field, choose what is sent (registrants, attendees with live minutes,
 * replay viewers, no-shows), then a status per contact. Failures stay in
 * place on this section (one calm line, red only for real failures, with
 * Retry), and reach the host's inbox and email too (the publishing failure
 * pattern, notification crm_sync_failed). "Also send to your webhooks" uses
 * the workspace's signed webhooks for any other tool.
 */

const CHOICES: Array<{ key: keyof SyncChoices; label: string }> = [
  { key: 'registrants', label: 'Everyone who registers' },
  { key: 'attendees', label: 'Attendees, with live minutes (after the show)' },
  { key: 'replay', label: 'Replay viewers' },
  { key: 'noShows', label: 'No-shows (after the show)' },
];

function Mapping({ draft, setDraft, view, fields }: { draft: WebinarCrm; setDraft: (d: WebinarCrm) => void; view: CrmView; fields: WebinarField[] }) {
  if (!draft.vendor) return null;
  const crmFields = view.fields[draft.vendor];
  const mappable = fields.filter((f) => f.type !== 'consent');
  return (
    <div className="space-y-2 p-4 sm:p-5">
      <p className="text-[15px] font-semibold">Fields</p>
      <p className="text-[14px] text-[#4A4E55]">Email and name always go. Pick where each answer goes{draft.vendor === 'mailchimp' ? '; a consent question ticked makes them a subscriber, otherwise they are added for this event only' : ''}.</p>
      {mappable.length === 0 && <p className="text-[14px] text-[#4A4E55]">Add questions to the page to send more.</p>}
      <div className="grid gap-2">
        {mappable.map((f) => (
          <label key={f.id} className="grid items-center gap-2 text-[14px] sm:grid-cols-[1fr_1fr]">
            <span className="truncate">{f.label}</span>
            <select aria-label={`${f.label} goes to`} value={draft.mapping[f.id] ?? ''} onChange={(e) => setDraft({ ...draft, mapping: { ...draft.mapping, [f.id]: e.target.value } })} className={INPUT}>
              <option value="">Not sent</option>
              {crmFields.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          </label>
        ))}
      </div>
    </div>
  );
}

function Audience({ draft, setDraft }: { draft: WebinarCrm; setDraft: (d: WebinarCrm) => void }) {
  const [lists, setLists] = useState<Array<{ id: string; name: string }> | string | null>(null);
  useEffect(() => { void loadLists('mailchimp').then(setLists).catch(() => setLists('Could not load your audiences.')); }, []);
  return (
    <div className="space-y-2 p-4 sm:p-5">
      <p className="text-[15px] font-semibold">Audience</p>
      {typeof lists === 'string' ? <p className="text-[14px] text-[#4A4E55]">{lists}</p> : (
        <select aria-label="Mailchimp audience" value={draft.listId} onChange={(e) => setDraft({ ...draft, listId: e.target.value })} className={`${INPUT} max-w-[320px]`}>
          <option value="">Pick an audience</option>
          {(lists ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      )}
    </div>
  );
}

function FailureLine({ view, sessionId, onDone }: { view: CrmView; sessionId: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const bad = view.contacts.counts.failed + view.contacts.counts.reconnect;
  if (!bad) return null;
  const name = view.vendors.find((v) => v.vendor === view.crm.vendor)?.name ?? 'your CRM';
  const retry = async () => { setBusy(true); await retryContacts(sessionId).catch(() => 0); setBusy(false); onDone(); };
  return (
    <div role="alert" data-testid="crm-failure" className="flex flex-wrap items-center gap-3 rounded-[16px] border-2 border-[#FF3B1F] bg-white p-4">
      <AlertCircle size={18} className="text-[#FF3B1F]" aria-hidden />
      <p className="flex-1 text-[15px]">{bad === 1 ? '1 contact did not reach' : `${bad} contacts did not reach`} {name}. The reason is next to each one below.</p>
      <button type="button" disabled={busy} onClick={() => void retry()} className={BTN_SECONDARY}>{busy ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />} Retry</button>
    </div>
  );
}

export function CrmSection({ sessionId, fields }: { sessionId: string; fields: WebinarField[] }) {
  const { data, error, loading, retry, setData } = useApiData<CrmView>(`webinar-crm:${sessionId}`, () => loadCrm(sessionId));
  const [draft, setDraft] = useState<WebinarCrm | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { if (data && !draft) setDraft(data.crm); }, [data, draft]);
  if (loading && !data) return <RowsSkeleton label="Loading CRM sync" rows={3} frame={false} />;
  if (!data || !draft) return error ? <LoadFailed error={error} what="CRM sync" onRetry={retry} /> : null;
  const save = async (patch: Partial<WebinarCrm> = draft) => {
    setBusy(true); setNote(null);
    const r = await saveCrm(sessionId, patch).catch(() => 'Could not reach Cue. Try again.');
    if (typeof r === 'string') setNote(r); else { setData(() => r); setDraft(r.crm); setNote('Saved'); }
    setBusy(false);
  };
  const resend = async () => { const r = await resendAll(sessionId).catch(() => 'Could not reach Cue.'); setNote(typeof r === 'string' ? r : `Sending ${r} ${r === 1 ? 'registrant' : 'registrants'}.`); retry(); };
  const connected = draft.vendor ? data.vendors.find((v) => v.vendor === draft.vendor)?.connection?.status === 'connected' : false;
  return (
    <div className="space-y-4">
      <FailureLine view={data} sessionId={sessionId} onDone={retry} />
      <CrmVendors vendors={data.vendors} picked={draft.vendor} sessionId={sessionId} onPick={(vendor) => setDraft({ ...draft, vendor, mapping: vendor === draft.vendor ? draft.mapping : {} })} onChanged={retry} />
      <div className={LIST_CARD}>
        {draft.vendor === 'mailchimp' && connected && <Audience draft={draft} setDraft={setDraft} />}
        {draft.vendor && <Mapping draft={draft} setDraft={setDraft} view={data} fields={fields} />}
        <div className="space-y-2 p-4 sm:p-5">
          <p className="text-[15px] font-semibold">Send</p>
          {CHOICES.map((c) => (
            <label key={c.key} className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={draft.sync[c.key]} onChange={(e) => setDraft({ ...draft, sync: { ...draft.sync, [c.key]: e.target.checked } })} className="h-4 w-4 accent-black" /> {c.label}</label>
          ))}
          <label className="flex items-center gap-2 pt-2 text-[14px]"><input type="checkbox" checked={draft.webhook} onChange={(e) => setDraft({ ...draft, webhook: e.target.checked })} className="h-4 w-4 accent-black" /> Also send these changes to your webhooks (Settings &gt; Developer, for Zapier, Make or your own tools)</label>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy} onClick={() => void save()} className={BTN_PRIMARY}>{busy && <Loader2 size={16} className="animate-spin" />} Save CRM sync</button>
        {(data.crm.vendor || data.crm.webhook) && <button type="button" onClick={() => void resend()} className={BTN_SECONDARY}>Send everyone again</button>}
        {note && <p role="status" className="text-[15px] text-[#4A4E55]">{note}</p>}
        {data.crm.vendor && !connected && <span className={CHIP}>Connect {data.vendors.find((v) => v.vendor === data.crm.vendor)?.name} to start sending</span>}
      </div>
      {data.crm.vendor && <CrmContacts view={data} onRefresh={retry} />}
    </div>
  );
}
