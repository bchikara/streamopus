'use client';

import { useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { BTN_PRIMARY, FOCUS, INPUT } from '../ui';
import { checkoutKeyFor, rememberCheckoutKey } from './ticketApi';
import { sendRegistration, visitorZone, type PublicPage, type RegisterAnswer, type WebinarField } from './api';

/**
 * The sign-up card (Livestorm and Zoom Webinar registration: name, email, the
 * host's own questions, one consent box, one button). Errors sit under the
 * field they belong to; the page never jumps to a dialog. `website` is a
 * honeypot hidden from people (and from screen readers and tab order).
 * A paid page says the price on the button ("Pay $20.00", Gumroad and Luma)
 * with the refund rule under it, then hands over to Stripe Checkout.
 */

type Values = Record<string, string | boolean>;

function FieldInput({ f, value, onChange, error }: { f: WebinarField; value: string | boolean | undefined; onChange: (v: string | boolean) => void; error?: string }) {
  const id = `field-${f.id}`;
  const label = `${f.label}${f.required ? '' : ' (optional)'}`;
  if (f.type === 'checkbox') {
    return (
      <label htmlFor={id} className="flex items-start gap-3 text-[15px]">
        <input id={id} type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} aria-invalid={Boolean(error)} className={`mt-0.5 h-5 w-5 shrink-0 accent-black ${FOCUS}`} />
        <span>{label}{error && <span className="mt-1 block text-[14px] text-[#C42A14]">{error}</span>}</span>
      </label>
    );
  }
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[14px] font-medium">{label}</label>
      {f.type === 'choice'
        ? (
          <select id={id} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value)} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} className={INPUT}>
            <option value="">Choose one</option>
            {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        )
        : <input id={id} type="text" maxLength={500} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value)} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} className={INPUT} />}
      {error && <p id={`${id}-error`} className="mt-1 text-[14px] text-[#C42A14]">{error}</p>}
    </div>
  );
}

export function RegisterForm({ publicId, page, onDone }: { publicId: string; page: PublicPage; onDone: (a: Extract<RegisterAnswer, { ok: true; kind: 'new' | 'again' }>) => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [consent, setConsent] = useState(false);
  const [website, setWebsite] = useState('');
  const [values, setValues] = useState<Values>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const a = await sendRegistration(publicId, { name, email, answers: values, consent, timezone: visitorZone(), website, ...(page.ticket ? { checkoutKey: checkoutKeyFor(publicId) ?? '' } : {}) });
      if (a.ok && a.kind === 'checkout') { rememberCheckoutKey(publicId, a.checkoutKey); window.location.assign(a.checkoutUrl); return; }
      if (a.ok) onDone(a); else setError({ message: a.message, field: a.field });
    } catch {
      setError({ message: 'Could not reach Cue. Check your connection and try again.' });
    } finally { setBusy(false); }
  };
  const errFor = (field: string) => (error?.field === field ? error.message : undefined);

  return (
    <form onSubmit={submit} noValidate className="space-y-4 rounded-[20px] border-2 border-black bg-white p-5 shadow-[0_4px_0_0_#000] sm:p-6" aria-label="Register">
      <div>
        <label htmlFor="reg-name" className="mb-1.5 block text-[14px] font-medium">Your name</label>
        <input id="reg-name" autoComplete="name" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} aria-invalid={Boolean(errFor('name'))} aria-describedby={errFor('name') ? 'reg-name-error' : undefined} className={INPUT} />
        {errFor('name') && <p id="reg-name-error" className="mt-1 text-[14px] text-[#C42A14]">{errFor('name')}</p>}
      </div>
      <div>
        <label htmlFor="reg-email" className="mb-1.5 block text-[14px] font-medium">Email</label>
        <input id="reg-email" type="email" autoComplete="email" required maxLength={200} value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={Boolean(errFor('email'))} aria-describedby={errFor('email') ? 'reg-email-error' : undefined} className={INPUT} />
        {errFor('email') && <p id="reg-email-error" className="mt-1 text-[14px] text-[#C42A14]">{errFor('email')}</p>}
      </div>
      {page.fields.map((f) => <FieldInput key={f.id} f={f} value={values[f.id]} onChange={(v) => setValues((p) => ({ ...p, [f.id]: v }))} error={errFor(f.id)} />)}
      <div aria-hidden className="absolute left-[-9999px] top-auto h-px w-px overflow-hidden">
        <label htmlFor="reg-website">Website</label>
        <input id="reg-website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
      </div>
      <label htmlFor="reg-consent" className="flex items-start gap-3 text-[14px] text-[#4A4E55]">
        <input id="reg-consent" type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} aria-invalid={Boolean(errFor('consent'))} className={`mt-0.5 h-5 w-5 shrink-0 accent-black ${FOCUS}`} />
        <span>{page.consentText} See the <a href="/privacy" target="_blank" className="underline underline-offset-2">privacy policy</a>.{errFor('consent') && <span className="mt-1 block text-[#C42A14]">{errFor('consent')}</span>}</span>
      </label>
      {error && !error.field && <p role="alert" className="text-[15px] text-[#C42A14]">{error.message}</p>}
      {error?.field && <p role="alert" className="sr-only">{error.message}</p>}
      <button type="submit" disabled={busy} className={`w-full sm:w-auto ${BTN_PRIMARY}`}>{busy && <Loader2 size={16} className="animate-spin" />} {page.ticket ? `Pay ${page.ticket.priceText}` : 'Register'}</button>
      {page.ticket && <p className="text-[14px] text-[#4A4E55]">{page.ticket.refundLine} You pay on Stripe&apos;s secure page; Cue never sees your card.</p>}
    </form>
  );
}
