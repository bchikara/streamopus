'use client';

import { useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { FOCUS, INPUT } from '../ui';
import { BRAND_BUTTON } from './EventShell';
import { checkoutKeyFor, rememberCheckoutKey } from './ticketApi';
import { sendRegistration, visitorZone, type PublicPage, type RegisterAnswer, type WebinarField } from './api';

/**
 * The sign-up card (Livestorm, Zoom Webinar and HubSpot form registration:
 * email first, as it is the key everything is sent by, then name, the host's
 * own questions in the host's order, one consent box, one button in the
 * brand's accent). Errors sit under the field they belong to; the page never
 * jumps to a dialog. Every answer is checked again on the server
 * (backend utils/webinarFields.ts). `website` is a honeypot hidden from
 * people (and from screen readers and tab order). A paid page says the price
 * on the button ("Pay $20.00", Gumroad and Luma) with the refund rule under
 * it, then hands over to Stripe Checkout. In the editor's preview the form
 * looks the same and sends nothing.
 */

type Value = string | boolean | string[];
type Values = Record<string, Value>;

const MAX: Record<string, number> = { text: 500, long: 2000, phone: 32, choice: 500 };

function ErrorLine({ error, id }: { error?: string; id?: string }) {
  return error ? <p id={id} className="mt-1 text-[14px] text-[#C42A14]">{error}</p> : null;
}

function BoxField({ f, value, onChange, error }: { f: WebinarField; value: Value | undefined; onChange: (v: Value) => void; error?: string }) {
  const id = `field-${f.id}`;
  return (
    <label htmlFor={id} className={`flex items-start gap-3 ${f.type === 'consent' ? 'text-[14px] text-[#4A4E55]' : 'text-[15px]'}`}>
      <input id={id} type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} aria-invalid={Boolean(error)} className={`mt-0.5 h-5 w-5 shrink-0 accent-black ${FOCUS}`} />
      <span>{f.label}{f.required ? '' : ' (optional)'}{error && <span className="mt-1 block text-[14px] text-[#C42A14]">{error}</span>}</span>
    </label>
  );
}

function MultiField({ f, value, onChange, error }: { f: WebinarField; value: Value | undefined; onChange: (v: Value) => void; error?: string }) {
  const picked = Array.isArray(value) ? value : [];
  const flip = (o: string, on: boolean) => onChange(on ? [...picked, o] : picked.filter((x) => x !== o));
  return (
    <fieldset aria-invalid={Boolean(error)}>
      <legend className="mb-1.5 text-[14px] font-medium">{f.label}{f.required ? '' : ' (optional)'}</legend>
      <div className="space-y-2">
        {f.options.map((o) => (
          <label key={o} className="flex items-center gap-3 text-[15px]">
            <input type="checkbox" checked={picked.includes(o)} onChange={(e) => flip(o, e.target.checked)} className={`h-5 w-5 shrink-0 accent-black ${FOCUS}`} /> {o}
          </label>
        ))}
      </div>
      <ErrorLine error={error} />
    </fieldset>
  );
}

function FieldInput({ f, value, onChange, error }: { f: WebinarField; value: Value | undefined; onChange: (v: Value) => void; error?: string }) {
  if (f.type === 'checkbox' || f.type === 'consent') return <BoxField f={f} value={value} onChange={onChange} error={error} />;
  if (f.type === 'multi') return <MultiField f={f} value={value} onChange={onChange} error={error} />;
  const id = `field-${f.id}`;
  const text = typeof value === 'string' ? value : '';
  const common = { id, value: text, 'aria-invalid': Boolean(error), 'aria-describedby': error ? `${id}-error` : undefined, className: INPUT };
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[14px] font-medium">{f.label}{f.required ? '' : ' (optional)'}</label>
      {f.type === 'choice'
        ? (
          <select {...common} onChange={(e) => onChange(e.target.value)}>
            <option value="">Choose one</option>
            {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        )
        : f.type === 'long'
          ? <textarea {...common} rows={4} maxLength={MAX.long} onChange={(e) => onChange(e.target.value)} />
          : <input {...common} type={f.type === 'phone' ? 'tel' : 'text'} autoComplete={f.type === 'phone' ? 'tel' : undefined} maxLength={MAX[f.type] ?? 500} onChange={(e) => onChange(e.target.value)} />}
      <ErrorLine error={error} id={`${id}-error`} />
    </div>
  );
}

interface FormProps {
  publicId: string; page: PublicPage;
  onDone: (a: Extract<RegisterAnswer, { ok: true; kind: 'new' | 'again' }>) => void;
  /** The editor's live preview: the form is drawn but sends nothing. */
  preview?: boolean;
}

export function RegisterForm({ publicId, page, onDone, preview = false }: FormProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [consent, setConsent] = useState(false);
  const [website, setWebsite] = useState('');
  const [values, setValues] = useState<Values>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (preview) { setError({ message: 'This is a preview. Nothing is sent.' }); return; }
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
        <label htmlFor="reg-email" className="mb-1.5 block text-[14px] font-medium">Email</label>
        <input id="reg-email" type="email" autoComplete="email" required maxLength={200} value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={Boolean(errFor('email'))} aria-describedby={errFor('email') ? 'reg-email-error' : undefined} className={INPUT} />
        <ErrorLine error={errFor('email')} id="reg-email-error" />
      </div>
      <div>
        <label htmlFor="reg-name" className="mb-1.5 block text-[14px] font-medium">Your name</label>
        <input id="reg-name" autoComplete="name" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} aria-invalid={Boolean(errFor('name'))} aria-describedby={errFor('name') ? 'reg-name-error' : undefined} className={INPUT} />
        <ErrorLine error={errFor('name')} id="reg-name-error" />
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
      <button type="submit" disabled={busy} className={`w-full sm:w-auto ${BRAND_BUTTON}`}>{busy && <Loader2 size={16} className="animate-spin" />} {page.ticket ? `Pay ${page.ticket.priceText}` : 'Register'}</button>
      {page.ticket && <p className="text-[14px] text-[#4A4E55]">{page.ticket.refundLine} You pay on Stripe&apos;s secure page; Cue never sees your card.</p>}
    </form>
  );
}
