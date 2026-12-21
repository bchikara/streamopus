'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check, Loader2 } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { answerRequest, loadRequest, ROLE_WORDS, type AccessRequestView, type GuestRole } from '@/lib/access/api';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';
import { BTN_PRIMARY, BTN_SECONDARY, RADIO } from '../ui';
import { LoadFailed } from '../states/LoadFailed';

/**
 * Answer an access request (Figma's and Google Drive's request email opens a
 * page with the person, their note, a role picker and Let in / Say no). One
 * decision, in place; the resolved state says what the person can now do.
 * Only owners and admins of the show's workspace reach it (404 otherwise).
 */

function Decide({ r, onDone }: { r: AccessRequestView; onDone: (v: AccessRequestView) => void }) {
  const [role, setRole] = useState<GuestRole>('commenter');
  const [busy, setBusy] = useState<'approve' | 'deny' | null>(null);
  const [problem, setProblem] = useState('');
  const go = async (decision: 'approve' | 'deny') => {
    setBusy(decision); setProblem('');
    const res = await answerRequest(r.id, decision, role);
    setBusy(null);
    if (!res.ok) { setProblem(res.message); return; }
    onDone(res.value);
  };
  return (
    <div className="space-y-4">
      <fieldset className="space-y-2">
        <legend className="mb-1 text-[14px] font-semibold">Let them in as</legend>
        {(['commenter', 'editor'] as const).map((x) => (
          <label key={x} className="flex items-start gap-2 text-[15px]">
            <input type="radio" name="guest-role" checked={role === x} onChange={() => setRole(x)} className={`${RADIO} mt-1`} data-testid={`access-role-${x}`} />
            <span><span className="font-medium">{ROLE_WORDS[x].label}</span> <span className="text-[#6B6F76]">{ROLE_WORDS[x].hint}</span></span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy !== null} onClick={() => void go('approve')} className={BTN_PRIMARY} data-testid="access-approve">{busy === 'approve' && <Loader2 size={15} className="animate-spin" aria-hidden />} Let in</button>
        <button type="button" disabled={busy !== null} onClick={() => void go('deny')} className={BTN_SECONDARY} data-testid="access-deny">Say no</button>
      </div>
      {problem && <p role="status" className="text-[14px] text-black">{problem}</p>}
    </div>
  );
}

export function AccessRequestPage({ id }: { id: string }) {
  const q = useApiData(`access:request:${id}`, () => loadRequest(id));
  const r = q.data;
  return (
    <div className={`${tapeFontVars} min-h-screen bg-white font-tape text-black antialiased`}>
      <AppBar current="library" />
      <main className="mx-auto max-w-[620px] px-5 pb-20 pt-10">
        {!r ? (q.error ? <LoadFailed error={q.error} what="the request" onRetry={q.retry} /> : <div className="h-40 animate-pulse rounded-[20px] bg-[#F6F7F8]" aria-busy="true" aria-label="Loading the request" />) : (
          <section aria-label="Access request" data-testid="access-request" data-status={r.status} className="space-y-5 rounded-[20px] bg-[#F6F7F8] p-6">
            <div>
              <h1 className="font-tape-display text-[28px] font-medium leading-tight">{r.who.name} asks to see {r.show.name}</h1>
              <p className="mt-1 text-[14px] text-[#4A4E55]">{r.who.email} · {r.via === 'review_link' ? 'from a review link that no longer works' : 'from the show'} · {new Date(r.createdAt).toLocaleString()}</p>
            </div>
            {r.message && <p className="whitespace-pre-wrap rounded-[12px] bg-white px-3 py-2 text-[15px]">&ldquo;{r.message}&rdquo;</p>}
            {r.status === 'pending' ? <Decide r={r} onDone={(v) => q.setData(v)} /> : (
              <p role="status" className="flex items-center gap-2 text-[15px]" data-testid="access-answered">
                <Check size={16} aria-hidden />
                {r.status === 'approved' ? `Let in as ${ROLE_WORDS[r.role ?? 'commenter'].label.toLowerCase()}. They see only this show.` : 'Turned down. They were told.'}
              </p>
            )}
            <Link href={`/dashboard/library?show=${r.show.id}`} className="inline-block text-[14px] font-semibold underline">Open {r.show.name}</Link>
          </section>
        )}
      </main>
    </div>
  );
}
