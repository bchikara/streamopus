'use client';

import { useEffect, useState } from 'react';
import { Hourglass } from 'lucide-react';
import { knockStatus, type KnockStatus } from '@/lib/meeting/large/roomApi';

/**
 * The knocker's side of a meeting's waiting room (Zoom: "Please wait, the
 * meeting host will let you in soon"; Teams' lobby). Calm, no countdown, no
 * spinner racing toward failure: one line that says what is happening, and
 * the page moves on by itself the moment the host admits them. Asks the
 * server every few seconds (backend GET /meeting-room/knock, which tells only
 * this person their own status).
 */

const EVERY_MS = 3000;

export function WaitingRoomCard({ sessionId, meetingName, onAdmitted }: { sessionId: string; meetingName: string; onAdmitted: () => void }) {
  const [status, setStatus] = useState<KnockStatus>('waiting');
  useEffect(() => {
    let stop = false;
    const ask = async () => {
      const r = await knockStatus(sessionId);
      if (stop) return;
      const s = r.body?.status;
      if (s === 'admitted') { stop = true; onAdmitted(); return; }
      if (s === 'denied' || s === 'none') { setStatus(s === 'none' ? 'denied' : s); stop = true; return; }
    };
    const t = window.setInterval(() => { void ask(); }, EVERY_MS);
    void ask();
    return () => { stop = true; window.clearInterval(t); };
  }, [sessionId, onAdmitted]);

  if (status === 'denied') {
    return (
      <div className="py-4 text-center" role="alert" data-testid="waiting-denied">
        <h1 className="font-tape-display text-[24px] font-semibold tracking-tight">The host did not let you in</h1>
        <p className="mt-2 text-[15px] text-[#4A4E55]">If you think that was a mistake, ask the host for a new link.</p>
      </div>
    );
  }
  return (
    <div className="py-4 text-center" role="status" data-testid="waiting-room">
      <span className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-full border-2 border-black bg-[#C7F000]"><Hourglass size={20} aria-hidden /></span>
      <h1 className="font-tape-display text-[24px] font-semibold tracking-tight">Waiting for the host to let you in</h1>
      <p className="mt-2 text-[15px] text-[#4A4E55]">{meetingName ? `${meetingName}. ` : ''}Keep this page open. You check your mic and camera before you go in.</p>
    </div>
  );
}
