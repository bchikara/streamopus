'use client';

import { useEffect, useMemo, useState } from 'react';
import { Copy, ExternalLink, Loader2 } from 'lucide-react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, BTN_DANGER_SM, INPUT } from '../../ui';
import { Switch } from '../parts';
import { HoursEditor, QuestionsEditor } from './HoursEditor';
import { deleteHostPage, saveHostPage, type HostPage, type ReleaseForm } from '@/lib/booking/api';
import { zoneChoices } from '@/lib/booking/slots';

/**
 * One show's booking page settings (Calendly's event type editor, one
 * screen): address and words, open or closed, length, buffer, notice and
 * how far ahead, the time zone the hours are in, weekly hours, questions and
 * the release guests sign. Saved together; the server checks every part.
 */

const LENGTHS = [15, 20, 30, 45, 60, 75, 90, 120, 150, 180];

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1">
      <span className="block text-[14px] font-medium">{label}</span>
      {children}
      {hint && <span className="block text-[13px] text-[#4A4E55]">{hint}</span>}
    </label>
  );
}

function Numbers({ d, set }: { d: HostPage; set: (p: Partial<HostPage>) => void }) {
  const num = (v: string) => Math.max(0, Math.floor(Number(v) || 0));
  return (
    <div className="grid gap-3 sm:grid-cols-4">
      <Field label="Length"><select value={d.durationMin} onChange={(e) => set({ durationMin: Number(e.target.value) })} className={INPUT}>{LENGTHS.map((m) => <option key={m} value={m}>{m} min</option>)}</select></Field>
      <Field label="Buffer" hint="Kept free around every session"><input type="number" min={0} max={120} value={d.bufferMin} onChange={(e) => set({ bufferMin: num(e.target.value) })} className={INPUT} /></Field>
      <Field label="Notice (hours)" hint="No bookings sooner than this"><input type="number" min={0} max={720} value={d.noticeHours} onChange={(e) => set({ noticeHours: num(e.target.value) })} className={INPUT} /></Field>
      <Field label="Days ahead"><input type="number" min={1} max={120} value={d.horizonDays} onChange={(e) => set({ horizonDays: num(e.target.value) })} className={INPUT} /></Field>
    </div>
  );
}

export function PageEditor({ page, releases, onSaved, onDeleted }: { page: HostPage; releases: ReleaseForm[]; onSaved: (p: HostPage) => void; onDeleted: () => void }) {
  const [d, setD] = useState(page);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [deleting, setDeleting] = useState(false);
  useEffect(() => setD(page), [page]);
  const set = (p: Partial<HostPage>) => setD((cur) => ({ ...cur, ...p }));
  const zones = useMemo(() => zoneChoices([page.timezone]), [page.timezone]);
  const link = typeof window !== 'undefined' ? `${window.location.origin}/book/${page.slug}` : `/book/${page.slug}`;
  const save = async () => {
    setBusy(true); setNote('');
    const r = await saveHostPage(page.id, {
      title: d.title, intro: d.intro, slug: d.slug, open: d.open, timezone: d.timezone, durationMin: d.durationMin, bufferMin: d.bufferMin,
      noticeHours: d.noticeHours, horizonDays: d.horizonDays, windows: d.windows, questions: d.questions, releaseFormId: d.releaseFormId,
    });
    setBusy(false);
    if (r.ok) { onSaved(r.value); setNote('Saved'); } else setNote(r.message);
  };
  return (
    <div className="space-y-5 p-5" data-testid="page-editor">
      <div className="flex flex-wrap items-center gap-2">
        <Switch label="Taking bookings" on={d.open} onChange={(open) => set({ open })} />
        <span className="text-[15px]">{d.open ? 'Taking bookings' : 'Closed'}</span>
        <span className="ml-auto flex gap-2">
          <button type="button" className={BTN_SECONDARY} onClick={() => void navigator.clipboard?.writeText(link)}><Copy size={14} aria-hidden /> Copy link</button>
          <a href={`/book/${page.slug}`} target="_blank" rel="noreferrer" className={BTN_SECONDARY}><ExternalLink size={14} aria-hidden /> Open</a>
        </span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Title"><input value={d.title} maxLength={80} onChange={(e) => set({ title: e.target.value })} className={INPUT} /></Field>
        <Field label="Address" hint={`/book/${d.slug}`}><input value={d.slug} maxLength={60} onChange={(e) => set({ slug: e.target.value.toLowerCase() })} className={INPUT} /></Field>
      </div>
      <Field label="Note for guests" hint="What the show is about and what to prepare."><textarea rows={3} value={d.intro} maxLength={600} onChange={(e) => set({ intro: e.target.value })} className={INPUT} /></Field>
      <Numbers d={d} set={set} />
      <Field label="Hours are in"><select value={d.timezone} onChange={(e) => set({ timezone: e.target.value })} className={INPUT}>{zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}</select></Field>
      <div><p className="mb-1 text-[14px] font-medium">Weekly hours</p><HoursEditor windows={d.windows} onChange={(windows) => set({ windows })} /></div>
      <div><p className="mb-2 text-[14px] font-medium">Questions for guests</p><QuestionsEditor questions={d.questions} onChange={(questions) => set({ questions })} /></div>
      <Field label="Release guests sign" hint={releases.length ? 'Guests sign it when they book, from their booking link, or in the green room.' : 'Make a release under Releases first.'}>
        <select value={d.releaseFormId ?? ''} onChange={(e) => set({ releaseFormId: e.target.value || null })} className={INPUT} data-testid="page-release">
          <option value="">No release</option>
          {releases.map((r) => <option key={r.id} value={r.id}>{r.name} (version {r.version})</option>)}
        </select>
      </Field>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {note && <p role="status" className="mr-auto text-[14px] text-[#4A4E55]">{note}</p>}
        {!deleting ? <button type="button" onClick={() => setDeleting(true)} className={BTN_SECONDARY}>Delete page</button> : (
          <>
            <button type="button" className={BTN_DANGER_SM} onClick={() => void deleteHostPage(page.id).then((r) => (r.ok ? onDeleted() : setNote(r.message)))}>Delete</button>
            <button type="button" autoFocus onClick={() => setDeleting(false)} className={BTN_SECONDARY}>Keep</button>
          </>
        )}
        <button type="button" onClick={() => void save()} disabled={busy} className={BTN_PRIMARY_SM} data-testid="page-save">{busy && <Loader2 size={14} className="animate-spin" aria-hidden />} Save</button>
      </div>
    </div>
  );
}
