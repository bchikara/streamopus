'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useApiData } from '@/lib/net/useApiData';
import { LoadError, kindOfStatus } from '@/lib/net/loadError';
import { loadOwnerCase, sendCounterNotice, type CounterBody, type OwnerCase } from '@/lib/trust/trustApi';
import { LoadFailed } from '../states/LoadFailed';
import { BTN_PRIMARY, BTN_SECONDARY } from '../ui';
import { Field, LegalPlaceholder, Statement, TrustShell } from './TrustShell';

/**
 * The owner's side of a copyright notice (/dmca/counter/<id>, linked from the
 * takedown email). YouTube's counter-notification: what was claimed and by
 * whom, then the 512(g)(3) form, each sworn statement a checkbox in the
 * law's words, the signature the name typed again. After sending, it says
 * when the item can come back. Only the owner sees it (server-checked).
 */

const EMPTY: CounterBody = { name: '', address: '', phone: '', email: '', explanation: '', mistake: false, consent: false, signature: '' };
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

function Summary({ c }: { c: OwnerCase }) {
  return (
    <section className="rounded-[20px] bg-[#F6F7F8] p-5 text-[15px]">
      <p><span className="text-[#4A4E55]">Claimed by</span> {c.complainant}</p>
      <p className="mt-1"><span className="text-[#4A4E55]">Their work</span> {c.work}</p>
      <p className="mt-1"><span className="text-[#4A4E55]">Your items taken down</span> {c.items.map((i) => i.label).join(', ') || 'none'}</p>
      {c.restoreAfter && <p className="mt-3 font-medium">Counter-notice sent. The item can come back after {day(c.restoreAfter)} unless the claimant tells us they filed a court action.</p>}
    </section>
  );
}

function CounterForm({ id, onSent }: { id: string; onSent: () => void }) {
  const [b, setB] = useState<CounterBody>(EMPTY);
  const [state, setState] = useState<{ kind: 'idle' | 'sending' } | { kind: 'failed'; message: string; field?: string }>({ kind: 'idle' });
  const set = <K extends keyof CounterBody>(k: K, v: CounterBody[K]) => setB((x) => ({ ...x, [k]: v }));
  const bad = (f: string) => state.kind === 'failed' && state.field === f;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setState({ kind: 'sending' });
    const r = await sendCounterNotice(id, b);
    if (r.ok) onSent(); else setState({ kind: 'failed', message: r.message, field: r.field });
  };
  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="mt-6 space-y-4">
      <Field label="Full legal name" invalid={bad('name')}>{(p) => <input {...p} value={b.name} onChange={(e) => set('name', e.target.value)} autoComplete="name" />}</Field>
      <Field label="Postal address" invalid={bad('address')}>{(p) => <textarea {...p} rows={2} value={b.address} onChange={(e) => set('address', e.target.value)} autoComplete="street-address" />}</Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Phone" invalid={bad('phone')}>{(p) => <input {...p} type="tel" value={b.phone} onChange={(e) => set('phone', e.target.value)} />}</Field>
        <Field label="Email" invalid={bad('email')}>{(p) => <input {...p} type="email" value={b.email} onChange={(e) => set('email', e.target.value)} />}</Field>
      </div>
      <Field label="Why the removal was a mistake" invalid={bad('explanation')}>{(p) => <textarea {...p} rows={4} value={b.explanation} onChange={(e) => set('explanation', e.target.value)} />}</Field>
      <Statement checked={b.mistake} onChange={(v) => set('mistake', v)} invalid={bad('mistake')}>I swear, under penalty of perjury, that I have a good faith belief that the material was removed or disabled as a result of mistake or misidentification of the material to be removed or disabled.</Statement>
      <Statement checked={b.consent} onChange={(v) => set('consent', v)} invalid={bad('consent')}>I consent to the jurisdiction of the Federal District Court for the judicial district in which my address is located (or, if outside the United States, any judicial district in which Cue may be found), and I will accept service of process from the person who sent the notice or their agent.</Statement>
      <Field label="Signature" hint="Type your full legal name again" invalid={bad('signature')}>{(p) => <input {...p} value={b.signature} onChange={(e) => set('signature', e.target.value)} />}</Field>
      {state.kind === 'failed' && <p role="alert" className="text-[14px] text-[#C42A14]">{state.message}</p>}
      <div className="flex justify-end"><button type="submit" className={BTN_PRIMARY} disabled={state.kind === 'sending'}>{state.kind === 'sending' ? 'Sending' : 'Send counter-notice'}</button></div>
    </form>
  );
}

async function load(id: string): Promise<OwnerCase> {
  const r = await loadOwnerCase(id);
  if (!r.ok) throw new LoadError(kindOfStatus(r.status), r.status);
  return r.case;
}

export function CounterNotice({ id }: { id: string }) {
  const { data, error, retry } = useApiData<OwnerCase>(`dmca-owner:${id}`, () => load(id));
  const intro = (
    <>
      <p>Someone told us that your content uses their copyrighted work, so we took it down. If you believe that is a mistake, or you have the rights to use it, you can send a counter-notice. We pass it to them, including your name and contact details.</p>
      <LegalPlaceholder>the final wording of this page and of the statements below.</LegalPlaceholder>
    </>
  );
  return (
    <TrustShell title="Counter-notice" intro={intro}>
      {error && !data && <LoadFailed error={error} what="this notice" onRetry={retry} missing="This notice is not about your content, or the link is wrong. Sign in with the account that owns the item." />}
      {data && <Summary c={data} />}
      {data?.canCounter && <CounterForm id={id} onSent={retry} />}
      {data && !data.canCounter && !data.restoreAfter && <p className="mt-4 text-[15px] text-[#4A4E55]">This notice is {data.status}; there is nothing to send right now.</p>}
      <p className="mt-6"><Link href="/dashboard" className={BTN_SECONDARY}>Back to Cue</Link></p>
    </TrustShell>
  );
}
