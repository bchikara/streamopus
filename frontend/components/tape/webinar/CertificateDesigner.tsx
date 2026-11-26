'use client';

import { useRef, useState, type ReactNode } from 'react';
import { FileText, ImagePlus, Loader2, X } from 'lucide-react';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT, LIST_CARD, SEGMENT, SEGMENTED } from '../ui';
import { CertificatePreview } from './CertificatePreview';
import { openPreview, saveDesign, uploadSignature, PLACEHOLDERS, type CertificateDesign, type CertificatesData, type CertRule } from './certApi';

/**
 * The certificate designer on the registration page: the rule (who earns
 * one), the wording with {name} {event} {date} {duration}, the signature, the
 * layout and paper, beside a live preview (Canva / Accredible pattern: edit
 * on one side, the result updates at once; the exact PDF one press away).
 * Colours and logo come from the brand kit chosen under Settings > Look, so
 * the page, emails and certificate always match. One Save for everything.
 */

function Row({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-2 p-4 sm:p-5">
      <p className="text-[15px] font-semibold">{title}</p>
      {hint && <p className="text-[14px] text-[#4A4E55]">{hint}</p>}
      {children}
    </div>
  );
}

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<[T, string]>; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className={`${SEGMENTED} w-fit`}>
      {options.map(([v, text]) => <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)} className={SEGMENT}>{text}</button>)}
    </div>
  );
}

function RuleRow({ d, set, rule }: { d: CertificateDesign; set: (p: Partial<CertificateDesign>) => void; rule: CertRule }) {
  return (
    <Row title="Who gets one" hint={`Registrants who watch at least this long. Empty uses 30% of the booked ${rule.bookedMinutes} minutes (${rule.defaultMinutes} min).`}>
      <label className="flex items-center gap-2 text-[14px]">
        <input type="number" min={1} max={1440} aria-label="Minimum minutes watched" placeholder={String(rule.defaultMinutes)} value={d.minMinutes ?? ''}
          onChange={(e) => set({ minMinutes: e.target.value && Number(e.target.value) >= 1 ? Math.floor(Number(e.target.value)) : null })} className={`${INPUT} max-w-[140px]`} />
        minutes watched
      </label>
      <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={d.replayCounts} onChange={(e) => set({ replayCounts: e.target.checked })} className="h-4 w-4 accent-black" /> Watching the replay counts too</label>
      <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={d.autoSend} onChange={(e) => set({ autoSend: e.target.checked })} className="h-4 w-4 accent-black" /> Email each certificate by itself after the show</label>
    </Row>
  );
}

function WordingRow({ d, set }: { d: CertificateDesign; set: (p: Partial<CertificateDesign>) => void }) {
  const area = useRef<HTMLTextAreaElement>(null);
  const insert = (key: string) => {
    const el = area.current;
    const at = el ? el.selectionStart : d.body.length;
    const end = el ? el.selectionEnd : at;
    set({ body: `${d.body.slice(0, at)}{${key}}${d.body.slice(end)}` });
    window.requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + key.length + 2, at + key.length + 2); });
  };
  return (
    <Row title="Wording">
      <label className="block text-[14px]"><span className="mb-1 block text-[#4A4E55]">Title</span>
        <input value={d.title} maxLength={80} onChange={(e) => set({ title: e.target.value })} className={INPUT} />
      </label>
      <label className="block text-[14px]"><span className="mb-1 block text-[#4A4E55]">Text</span>
        <textarea ref={area} rows={3} maxLength={600} value={d.body} onChange={(e) => set({ body: e.target.value })} className={`${INPUT} resize-y`} />
      </label>
      <div className="flex flex-wrap items-center gap-1.5 text-[13px] text-[#4A4E55]">
        Insert:
        {PLACEHOLDERS.map((k) => <button key={k} type="button" onClick={() => insert(k)} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`}>{`{${k}}`}</button>)}
      </div>
    </Row>
  );
}

function SignatureRow({ d, set }: { d: CertificateDesign; set: (p: Partial<CertificateDesign>) => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true); setNote(null);
    const r = await uploadSignature(file).catch(() => ({ error: 'Could not reach Cue. Try again.' }));
    if ('url' in r) set({ signImage: r.url }); else setNote(r.error);
    setBusy(false);
  };
  return (
    <Row title="Signature" hint="Optional. A PNG with a transparent background looks best.">
      <div className="grid gap-3 sm:grid-cols-2">
        <input aria-label="Signer name" placeholder="Name" maxLength={80} value={d.signName} onChange={(e) => set({ signName: e.target.value })} className={INPUT} />
        <input aria-label="Signer title" placeholder="Title, e.g. Head of Programs" maxLength={80} value={d.signTitle} onChange={(e) => set({ signTitle: e.target.value })} className={INPUT} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className={`${BTN_SECONDARY} cursor-pointer`}>
          {busy ? <Loader2 size={15} className="animate-spin" /> : <ImagePlus size={15} />} {d.signImage ? 'Replace signature picture' : 'Add signature picture'}
          <input type="file" accept="image/png,image/jpeg" className="sr-only" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        {d.signImage && <button type="button" onClick={() => set({ signImage: '' })} className={BTN_SECONDARY}><X size={15} /> Remove picture</button>}
      </div>
      {note && <p role="status" className="text-[14px] text-[#4A4E55]">{note}</p>}
    </Row>
  );
}

export function CertificateDesigner({ sessionId, data, onSaved }: { sessionId: string; data: CertificatesData; onSaved: (d: CertificateDesign, r: CertRule) => void }) {
  const [d, setD] = useState<CertificateDesign>(data.design);
  const [busy, setBusy] = useState<'save' | 'pdf' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const set = (p: Partial<CertificateDesign>) => { setD((prev) => ({ ...prev, ...p })); setNote(null); };
  const save = async () => {
    setBusy('save');
    const r = await saveDesign(sessionId, { ...d, enabled: undefined }).catch(() => 'Could not reach Cue. Try again.');
    if (typeof r === 'string') setNote(r); else { setD(r.design); onSaved(r.design, r.rule); setNote('Saved'); }
    setBusy(null);
  };
  const pdf = async () => {
    setBusy('pdf');
    setNote(await openPreview(sessionId, d).catch(() => 'Could not reach Cue. Try again.'));
    setBusy(null);
  };
  const sample = { name: 'Alex Sample', event: 'This show', date: 'the show date', duration: '52 minutes' };
  return (
    <div className="space-y-4">
      <CertificatePreview design={d} brand={data.brand} fill={sample} code="CUE-SAMP-LE00-0000" issuer={data.host || 'You'} />
      <div className={LIST_CARD}>
        <RuleRow d={d} set={set} rule={data.rule} />
        <WordingRow d={d} set={set} />
        <SignatureRow d={d} set={set} />
        <Row title="Look" hint="Colours and logo come from the brand kit under Settings > Look.">
          <div className="flex flex-wrap gap-3">
            <Segmented label="Layout" value={d.layout} options={[['classic', 'Classic'], ['modern', 'Modern']]} onChange={(layout) => set({ layout })} />
            <Segmented label="Paper" value={d.paper} options={[['a4', 'A4'], ['letter', 'Letter']]} onChange={(paper) => set({ paper })} />
          </div>
        </Row>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy !== null} onClick={() => void save()} className={BTN_PRIMARY}>{busy === 'save' && <Loader2 size={16} className="animate-spin" />} Save certificate</button>
        <button type="button" disabled={busy !== null} onClick={() => void pdf()} className={BTN_SECONDARY}>{busy === 'pdf' ? <Loader2 size={15} className="animate-spin" /> : <FileText size={15} />} Open PDF preview</button>
        {note && <p role="status" className="text-[15px] text-[#4A4E55]">{note}</p>}
      </div>
    </div>
  );
}
