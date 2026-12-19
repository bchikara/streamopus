'use client';

import { useState } from 'react';
import { sendDmcaNotice, type DmcaBody } from '@/lib/trust/trustApi';
import { BTN_PRIMARY } from '../ui';
import { Field, LegalPlaceholder, Statement, TrustShell } from './TrustShell';

/**
 * The copyright notice form (/dmca). YouTube's and Vimeo's webforms: every
 * element 17 USC 512(c)(3)(A) requires is its own field, the two sworn
 * statements are checkboxes in the law's words, and the signature is the
 * name typed again. The server checks the same rules (backend
 * utils/trustRules.ts checkDmcaNotice). Ends on a reference number.
 */

const EMPTY: DmcaBody = { name: '', address: '', phone: '', email: '', work: '', urls: '', onBehalfOf: '', goodFaith: false, accurate: false, signature: '' };

function Intro() {
  return (
    <>
      <p>If something on Cue uses your copyrighted work without permission, send a notice here. We take the material down, tell the person who posted it, and give them the chance to send a counter-notice.</p>
      <p>Sending a false notice can make you liable for damages (17 USC 512(f)). If you are not sure the use is infringing, for example because it may be fair use, talk to a lawyer first.</p>
      <LegalPlaceholder>Cue&apos;s designated DMCA agent (name, postal address, phone, email) as registered with the US Copyright Office, and the final wording of this page.</LegalPlaceholder>
    </>
  );
}

export function DmcaForm({ initialUrl }: { initialUrl: string }) {
  const [b, setB] = useState<DmcaBody>({ ...EMPTY, urls: initialUrl });
  const [state, setState] = useState<{ kind: 'idle' | 'sending' } | { kind: 'sent'; reference: string } | { kind: 'failed'; message: string; field?: string }>({ kind: 'idle' });
  const set = <K extends keyof DmcaBody>(k: K, v: DmcaBody[K]) => setB((x) => ({ ...x, [k]: v }));
  const bad = (f: string) => state.kind === 'failed' && state.field === f;

  if (state.kind === 'sent') {
    return (
      <TrustShell title="Copyright notice received" intro={<p>Thank you. Your reference is <strong className="font-mono">{state.reference}</strong>. We review notices by hand and will email you at {b.email} when it has been handled.</p>}>
        <span />
      </TrustShell>
    );
  }
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setState({ kind: 'sending' });
    const r = await sendDmcaNotice(b);
    setState(r.ok ? { kind: 'sent', reference: r.reference ?? '' } : { kind: 'failed', message: r.message, field: r.field });
  };
  return (
    <TrustShell title="Copyright (DMCA) notice" intro={<Intro />}>
      <form onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
        <Field label="Full legal name" invalid={bad('name')}>{(p) => <input {...p} value={b.name} onChange={(e) => set('name', e.target.value)} autoComplete="name" />}</Field>
        <Field label="Acting for (optional)" hint="The copyright owner, if you are their agent">{(p) => <input {...p} value={b.onBehalfOf} onChange={(e) => set('onBehalfOf', e.target.value)} />}</Field>
        <Field label="Postal address" invalid={bad('address')}>{(p) => <textarea {...p} rows={2} value={b.address} onChange={(e) => set('address', e.target.value)} autoComplete="street-address" />}</Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Phone" invalid={bad('phone')}>{(p) => <input {...p} type="tel" value={b.phone} onChange={(e) => set('phone', e.target.value)} autoComplete="tel" />}</Field>
          <Field label="Email" invalid={bad('email')}>{(p) => <input {...p} type="email" value={b.email} onChange={(e) => set('email', e.target.value)} autoComplete="email" />}</Field>
        </div>
        <Field label="The copyrighted work" hint="What is yours: a title, a link to the original, a registration number" invalid={bad('work')}>{(p) => <textarea {...p} rows={3} value={b.work} onChange={(e) => set('work', e.target.value)} />}</Field>
        <Field label="Where it is on Cue" hint="One link per line: the watch, review or podcast address" invalid={bad('urls')}>{(p) => <textarea {...p} rows={3} value={b.urls} onChange={(e) => set('urls', e.target.value)} />}</Field>
        <Statement checked={b.goodFaith} onChange={(v) => set('goodFaith', v)} invalid={bad('goodFaith')}>I have a good faith belief that use of the material in the manner complained of is not authorized by the copyright owner, its agent, or the law.</Statement>
        <Statement checked={b.accurate} onChange={(v) => set('accurate', v)} invalid={bad('accurate')}>The information in this notice is accurate, and under penalty of perjury, I am the owner, or authorized to act on behalf of the owner, of an exclusive right that is allegedly infringed.</Statement>
        <Field label="Signature" hint="Type your full legal name again" invalid={bad('signature')}>{(p) => <input {...p} value={b.signature} onChange={(e) => set('signature', e.target.value)} />}</Field>
        {state.kind === 'failed' && <p role="alert" className="text-[14px] text-[#C42A14]">{state.message}</p>}
        <div className="flex justify-end"><button type="submit" className={BTN_PRIMARY} disabled={state.kind === 'sending'}>{state.kind === 'sending' ? 'Sending' : 'Send notice'}</button></div>
      </form>
    </TrustShell>
  );
}
