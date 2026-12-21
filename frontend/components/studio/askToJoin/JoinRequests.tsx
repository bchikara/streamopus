'use client';

import { useEffect, useState } from 'react';
import { UserPlus } from 'lucide-react';
import { useSocket } from '@/contexts/SocketContext';
import { useMeetingRoom } from '@/components/studio/meeting/large/useMeetingRoom';
import { BTN_EQUAL_SM, BTN_PRIMARY_SM, BTN_SECONDARY, DIALOG, FOCUS } from '@/components/tape/ui';

/**
 * "<name> wants to join — Let in / Deny" for the host, co-hosts and producers
 * of a studio (studio-ask-to-join). People knocking come from the guest link
 * with the waiting room on, or asked from the studio address.
 *
 * Google Meet's admit prompt and Zoom's waiting-room notice: a small card in
 * the corner that never covers the show or takes focus, one person at a time
 * with the two answers, "+N more" with Let everyone in when several wait. It
 * can be tucked into a pill ("2 waiting") and comes back for the next new
 * knock. The list comes from the server's `meeting-lobby` push to the crew
 * room (services/meetingLobby.ts), read again after a reconnect.
 */
export function JoinRequests({ sessionId }: { sessionId: string }) {
  const { socket } = useSocket();
  const { waiting, admit, deny } = useMeetingRoom(sessionId, socket);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tucked, setTucked] = useState<string | null>(null);
  const first = waiting[0];
  const newest = waiting[waiting.length - 1]?.userId ?? null;

  // A new knock brings the card back out.
  useEffect(() => { if (tucked && newest && newest !== tucked) setTucked(null); }, [newest, tucked]);
  useEffect(() => { if (!first) setError(''); }, [first]);

  if (!first) return null;
  const act = async (fn: () => Promise<string | null>) => {
    setBusy(true);
    setError((await fn()) ?? '');
    setBusy(false);
  };

  if (tucked) {
    return (
      <button type="button" onClick={() => setTucked(null)} data-testid="join-requests-pill"
        className={`${BTN_SECONDARY} fixed right-4 top-20 z-50 shadow-[0_3px_0_0_#000]`}>
        <UserPlus size={16} aria-hidden="true" /> {waiting.length} waiting
      </button>
    );
  }
  const more = waiting.length - 1;
  return (
    <section aria-label="People asking to join" data-testid="join-request" className={`${DIALOG} fixed right-4 top-20 z-50 w-[min(340px,calc(100vw-32px))] p-4 text-black`}>
      <div role="status" aria-live="polite">
        <p className="text-[15px] font-semibold"><span data-testid="join-request-name">{first.name}</span> wants to join</p>
        <p className="mt-0.5 text-[13px] text-[#4A4E55]">{first.asked ? 'Asked from the studio address.' : 'Came by the guest link.'} They join backstage as a guest.</p>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} onClick={() => void act(() => admit([first.userId]))} className={BTN_PRIMARY_SM} data-testid="join-request-let-in">Let in</button>
        <button type="button" disabled={busy} onClick={() => void act(() => deny(first.userId))} className={BTN_EQUAL_SM} data-testid="join-request-deny">Deny</button>
        <button type="button" onClick={() => setTucked(newest)} className={`ml-auto rounded-full px-2 py-1 text-[13px] text-[#4A4E55] underline-offset-2 hover:underline ${FOCUS}`}>Later</button>
      </div>
      {more > 0 && (
        <p className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#E3E5E8] pt-3 text-[13px]">
          +{more} more waiting
          <button type="button" disabled={busy} onClick={() => void act(() => admit('all'))} className={`font-semibold underline underline-offset-2 ${FOCUS}`}>Let everyone in</button>
        </p>
      )}
      {error && <p role="alert" className="mt-2 text-[13px] font-medium text-[#C42A14]">{error}</p>}
    </section>
  );
}
