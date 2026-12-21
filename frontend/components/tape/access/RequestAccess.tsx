'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check, Loader2, Lock } from 'lucide-react';
import { askForAccess } from '@/lib/access/api';
import { BTN_PRIMARY, INPUT } from '../ui';

/**
 * "You need access" (Figma's and Google Docs' no-access page): one calm
 * screen in place of the content, one main action (Request access) with an
 * optional note, and a resolved state that says what happens next. It never
 * says whether the show exists: the server answers "sent" either way, so the
 * page cannot be used to probe ids. Shown on a show the caller cannot open
 * and on a turned-off review link when signed in.
 */

export function RequestAccess({ projectId, token, what = 'this show' }: { projectId?: string; token?: string; what?: string }) {
  const [note, setNote] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | 'open'>('idle');
  const [problem, setProblem] = useState('');
  const send = async () => {
    setState('busy'); setProblem('');
    const r = await askForAccess({ ...(projectId ? { projectId } : {}), ...(token ? { token } : {}), ...(note.trim() ? { message: note.trim() } : {}) });
    if (!r.ok) { setState('idle'); setProblem(r.message); return; }
    setState(r.value.state === 'open' ? 'open' : 'sent');
  };
  return (
    <section aria-label="Request access" data-testid="request-access" data-state={state} className="mx-auto mt-10 max-w-[520px] space-y-4 rounded-[20px] bg-[#F6F7F8] p-6 text-[15px]">
      <span className="grid h-10 w-10 place-items-center rounded-full bg-white ring-1 ring-[#E3E5E8]"><Lock size={18} aria-hidden /></span>
      {state === 'sent' ? (
        <div role="status" className="space-y-1">
          <p className="flex items-center gap-2 font-semibold"><Check size={16} aria-hidden /> Request sent</p>
          <p className="text-[#4A4E55]">If {what} exists, its team has been asked. You will get an email and a line in your inbox when they answer.</p>
        </div>
      ) : state === 'open' ? (
        <p role="status">You can already open it. {projectId && <Link href={`/dashboard/library?show=${projectId}`} className="font-semibold underline">Open it</Link>}</p>
      ) : (
        <>
          <div>
            <h2 className="font-tape-display text-[22px] font-medium">You need access</h2>
            <p className="mt-1 text-[#4A4E55]">You cannot open {what} with this account. Ask its team; they can let you in as a guest on just this show.</p>
          </div>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} placeholder="A note for them (optional)" aria-label="A note for the team" className={`${INPUT} !py-2`} data-testid="request-access-note" />
          <button type="button" onClick={() => void send()} disabled={state === 'busy'} className={BTN_PRIMARY} data-testid="request-access-send">{state === 'busy' && <Loader2 size={15} className="animate-spin" aria-hidden />} Request access</button>
          {problem && <p role="status" className="text-[14px] text-black">{problem}</p>}
        </>
      )}
    </section>
  );
}
