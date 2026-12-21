'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Hourglass, Loader2 } from 'lucide-react';
import { BTN_PRIMARY, BTN_SECONDARY } from '@/components/tape/ui';
import { askStatus, askToJoin, cancelAsk, viewOfAnswer, type AskView } from '@/lib/studio/askToJoin';

/**
 * The studio address for someone with no seat (studio-ask-to-join).
 *
 * Google Meet's "Ask to join": the page names the account that will ask,
 * one button sends the request, then one calm line ("Asking to be let in")
 * with Cancel, and the page moves on by itself the moment the host says yes.
 * Zoom's waiting room: no countdown, no spinner racing toward failure. The
 * page shows nothing about the session (no title, no host, no people) until
 * they are let in. Asks every few seconds while waiting; the server says only
 * this person's own status.
 */

const EVERY_MS = 3000;

function Shell({ title, line, children, testId, live, icon }: { title: string; line: string; children?: ReactNode; testId: string; live?: boolean; icon?: ReactNode }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-white px-4 text-center text-black">
      <div className="max-w-sm" data-testid={testId} role={live ? 'status' : undefined}>
        {icon}
        <h1 className="mb-2 font-tape-display text-[28px] font-semibold tracking-tight text-black">{title}</h1>
        <p className="text-[15px] text-[#4A4E55]">{line}</p>
        {children && <div className="mt-5 flex flex-col items-center gap-2">{children}</div>}
      </div>
    </div>
  );
}

function useAsk(ref: string, onAdmitted: () => void) {
  const [view, setView] = useState<AskView>('idle');
  const [recording, setRecording] = useState(false);
  const [note, setNote] = useState('');
  const waiting = useRef(false);
  const apply = useCallback((v: AskView, rec?: boolean) => {
    waiting.current = v === 'waiting';
    setRecording(rec === true);
    setView(v);
    if (v === 'admitted') onAdmitted();
  }, [onAdmitted]);

  // A reload while waiting picks the wait back up.
  useEffect(() => {
    void askStatus(ref).then((r) => { if (r.body?.status && r.body.status !== 'none') apply(viewOfAnswer(r, false), r.body.recording); });
  }, [ref, apply]);

  useEffect(() => {
    if (view !== 'waiting') return;
    const t = window.setInterval(() => {
      void askStatus(ref).then((r) => { if (waiting.current) apply(viewOfAnswer(r, true), r.body?.recording); });
    }, EVERY_MS);
    return () => window.clearInterval(t);
  }, [view, ref, apply]);

  const ask = async () => {
    setNote('');
    setView('asking');
    const r = await askToJoin(ref);
    if (r.status === 0) { setNote('Can’t reach Cue right now. Try again in a moment.'); setView('idle'); return; }
    const v = viewOfAnswer(r, false);
    if (v === 'busy') setNote(r.body?.message ?? 'Try again in a few minutes.');
    apply(v, r.body?.recording);
  };
  const cancel = async () => {
    waiting.current = false;
    await cancelAsk(ref);
    setNote('You stopped asking.');
    setView('idle');
  };
  return { view, recording, note, ask, cancel };
}

export function AskToJoin({ studioRef, name, onAdmitted }: { studioRef: string; name: string; onAdmitted: () => void }) {
  const { view, recording, note, ask, cancel } = useAsk(studioRef, onAdmitted);
  const signIn = `/signin?redirect=${encodeURIComponent(`/studio/${studioRef}`)}`;

  if (view === 'waiting' || view === 'admitted') {
    return (
      <Shell title="Waiting for the host to let you in" line={`They see your name, ${name}. Keep this page open.`} testId="ask-waiting" live
        icon={<span className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-full border-2 border-black bg-[#C7F000]"><Hourglass size={20} aria-hidden /></span>}>
        {recording && (
          <p className="inline-flex items-center gap-2 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-semibold" data-testid="ask-recording">
            <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[#FF3B1F]" aria-hidden="true" />This session is being recorded
          </p>
        )}
        <button type="button" onClick={() => void cancel()} className={BTN_SECONDARY} data-testid="ask-cancel">Cancel</button>
      </Shell>
    );
  }
  if (view === 'denied') return <Shell title="The host didn’t let you in" line="You can ask again later, or ask the host for the join link." testId="ask-denied" live />;
  if (view === 'unavailable') return <Shell title="You can’t ask to join this session" line="Open the join link the host sent you to get a seat." testId="ask-unavailable" />;
  if (view === 'needs-account') {
    return (
      <Shell title="Sign in to ask to join" line="Asking to join needs your Cue account, so the host knows who is asking." testId="ask-needs-account">
        <Link href={signIn} className={BTN_PRIMARY}>Sign in</Link>
      </Shell>
    );
  }
  const lapsed = view === 'lapsed';
  return (
    <Shell title={lapsed ? 'Nobody answered yet' : 'You are not on this session yet'}
      line={lapsed ? 'Your request ran out after 10 minutes. You can ask again.' : 'Ask the host to let you in, or open the join link they sent you.'} testId="ask-idle">
      <button type="button" onClick={() => void ask()} disabled={view === 'asking'} className={BTN_PRIMARY} data-testid="ask-to-join">
        {view === 'asking' && <Loader2 size={16} className="animate-spin" aria-hidden />}{lapsed ? 'Ask again' : 'Ask to join'}
      </button>
      <p className="text-[13px] text-[#4A4E55]">Asking as {name}</p>
      {note && <p role="status" className="text-[14px] font-medium">{note}</p>}
    </Shell>
  );
}
