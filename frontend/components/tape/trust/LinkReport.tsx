'use client';

import { useState } from 'react';
import Link from 'next/link';
import { REPORT_REASONS, sendReport, type ReportReason } from '@/lib/trust/trustApi';
import { BTN_PRIMARY } from '../ui';
import { Field, TrustShell } from './TrustShell';

/**
 * /report: report anything on Cue by its link, for places without their own
 * Report link (a podcast feed or episode in a podcast app, a page someone
 * forwarded). Same reasons and the same hand-off for copyright as the dialog
 * (ReportLink.tsx).
 */
export function LinkReport({ initialUrl }: { initialUrl: string }) {
  const [url, setUrl] = useState(initialUrl);
  const [reason, setReason] = useState<ReportReason | ''>('');
  const [details, setDetails] = useState('');
  const [email, setEmail] = useState('');
  const [state, setState] = useState<{ kind: 'idle' | 'sending' } | { kind: 'sent'; message: string } | { kind: 'failed'; message: string; field?: string }>({ kind: 'idle' });

  if (state.kind === 'sent') return <TrustShell title="Thanks for telling us" intro={<p>{state.message} We do not tell the owner who sent a report.</p>}><span /></TrustShell>;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason || reason === 'copyright') return;
    setState({ kind: 'sending' });
    const r = await sendReport({ target: { kind: 'link', url }, reason, details, email });
    setState(r.ok ? { kind: 'sent', message: r.message } : { kind: 'failed', message: r.message, field: r.field });
  };
  return (
    <TrustShell title="Report content" intro={<p>Tell us about something on Cue that breaks the rules: a watch page, a review link, a podcast episode. Our team reviews every report.</p>}>
      <form onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
        <Field label="Link to the content">{(p) => <input {...p} type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" />}</Field>
        <Field label="Reason" invalid={state.kind === 'failed' && state.field === 'reason'}>
          {(p) => (
            <select {...p} value={reason} onChange={(e) => setReason(e.target.value as ReportReason)}>
              <option value="" disabled>Pick one</option>
              {REPORT_REASONS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            </select>
          )}
        </Field>
        {reason === 'copyright'
          ? <p className="rounded-[14px] bg-[#F6F7F8] p-3 text-[14px]">Copyright needs a few details the law asks for. <Link className="font-semibold underline" href={`/dmca?url=${encodeURIComponent(url)}`}>Open the copyright form</Link></p>
          : (
            <>
              <Field label={`Details${reason === 'other' ? '' : ' (optional)'}`} invalid={state.kind === 'failed' && state.field === 'details'}>{(p) => <textarea {...p} rows={3} value={details} onChange={(e) => setDetails(e.target.value)} />}</Field>
              <Field label="Your email (optional)" invalid={state.kind === 'failed' && state.field === 'email'}>{(p) => <input {...p} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
            </>
          )}
        {state.kind === 'failed' && <p role="alert" className="text-[14px] text-[#C42A14]">{state.message}</p>}
        {reason !== 'copyright' && <div className="flex justify-end"><button type="submit" className={BTN_PRIMARY} disabled={!reason || !url || state.kind === 'sending'}>{state.kind === 'sending' ? 'Sending' : 'Send report'}</button></div>}
      </form>
    </TrustShell>
  );
}
