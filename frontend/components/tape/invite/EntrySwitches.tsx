'use client';

import { useEffect, useState } from 'react';
import { readRoom, changeRoom, type MeetingRoomState } from '@/lib/meeting/large/roomApi';
import { Switch } from '../settings/parts';
import { LIST_CARD } from '../ui';

/**
 * Who gets in without the host's yes, per session (studio-ask-to-join):
 * "Guests wait until you let them in" (the waiting room for the guest link;
 * the producer link never waits) and "Allow people to ask to join" (people
 * with no link asking from the studio address). Zoom keeps "Waiting room"
 * beside the invite link, and Google Meet keeps its access setting in the
 * meeting's host controls: we show the same two switches in the Invite panel
 * and the session's settings. Changes save at once.
 */
export function EntrySwitches({ sessionId }: { sessionId: string }) {
  const [room, setRoom] = useState<MeetingRoomState | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let gone = false;
    void readRoom(sessionId).then((r) => { if (!gone && r.body?.room) setRoom(r.body.room); });
    return () => { gone = true; };
  }, [sessionId]);

  if (!room) return null;
  const set = async (patch: Partial<Pick<MeetingRoomState, 'waitingRoom' | 'askToJoin'>>) => {
    const before = room;
    setRoom({ ...room, ...patch });
    setError('');
    const r = await changeRoom(sessionId, patch);
    if (r.body?.room) setRoom(r.body.room);
    else { setRoom(before); setError(r.body?.message ?? 'That did not save. Try again.'); }
  };
  const ask = room.askToJoin !== false;

  return (
    <section className="space-y-2" aria-label="Who gets in">
      <p className="text-[15px] font-semibold">Who gets in</p>
      <div className={LIST_CARD}>
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="text-[15px] font-medium">Guests wait until you let them in</p>
            <p className="text-[13px] text-[#4A4E55]">With the guest link they wait for your yes. Producers come straight in.</p>
          </div>
          <span data-testid="entry-waiting-room"><Switch label="Guests wait until you let them in" on={room.waitingRoom} onChange={(v) => void set({ waitingRoom: v })} /></span>
        </div>
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="text-[15px] font-medium">Allow people to ask to join</p>
            <p className="text-[13px] text-[#4A4E55]">Signed-in people who open the studio address without a link can ask. You decide.</p>
          </div>
          <span data-testid="entry-ask-to-join"><Switch label="Allow people to ask to join" on={ask} onChange={(v) => void set({ askToJoin: v })} /></span>
        </div>
      </div>
      {error && <p role="alert" className="text-[14px] font-medium text-[#C42A14]">{error}</p>}
    </section>
  );
}
