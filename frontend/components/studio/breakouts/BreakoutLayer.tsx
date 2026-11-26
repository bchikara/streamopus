'use client';

import { useEffect, useState } from 'react';
import { LayoutGrid } from 'lucide-react';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { BTN_SECONDARY } from '@/components/tape/ui';
import { canChoose, clockText, timerLeft } from '@/lib/studio/breakouts';
import { useBreakouts } from './useBreakouts';
import { BreakoutStage } from './BreakoutStage';
import { BreakoutPanel } from './BreakoutPanel';
import { BroadcastBanner, ClosingBar, MovingVeil, RoomChooser } from './BreakoutNotices';

/** The More menu's "Breakout rooms" item opens the panel with this event. */
export const BREAKOUTS_EVENT = 'cue:breakouts';

/**
 * Breakout rooms over the studio, for every role. Sits beside the host,
 * producer and guest views without changing them: while you are in a
 * breakout room it covers the studio with that room; in the main room it
 * only shows the countdown, broadcasts and (for the crew) a pill back to the
 * panel. References in each part (Zoom and Google Meet breakout rooms).
 */
export function BreakoutLayer({ sessionId, role }: { sessionId: string; role: 'host' | 'producer' | 'guest' }) {
  const b = useBreakouts(sessionId);
  const { user } = useUserProfile();
  const myId = user?.id ?? '';
  const crew = role !== 'guest';
  const [panel, setPanel] = useState(false);
  const [chooser, setChooser] = useState<'auto' | 'open' | 'closed'>('auto');
  const view = b.view;

  useEffect(() => {
    if (!crew) return;
    const open = () => setPanel(true);
    window.addEventListener(BREAKOUTS_EVENT, open);
    return () => window.removeEventListener(BREAKOUTS_EVENT, open);
  }, [crew]);

  const inRoom = Boolean(view?.myRoomId) && !b.moving;
  const choosing = !crew && canChoose(view);
  const showChooser = choosing && (chooser === 'open' || (chooser === 'auto' && !view?.myRoomId));
  const left = timerLeft(view, b.now);

  return (
    <>
      {inRoom && view && (
        <BreakoutStage view={view} now={b.now} myId={myId}
          onBack={crew ? () => b.send('visit', { roomId: null }) : undefined} onPanel={crew ? () => setPanel(true) : undefined} />
      )}
      {crew && view && view.phase !== 'draft' && !inRoom && !panel && (
        <button type="button" onClick={() => setPanel(true)} data-testid="breakout-pill"
          className={`${BTN_SECONDARY} fixed bottom-24 left-4 z-30 shadow-[0_3px_0_0_#000]`}>
          <LayoutGrid size={16} aria-hidden="true" /> Breakout rooms open{left !== null ? ` · ${clockText(left)}` : ''}
        </button>
      )}
      {choosing && view && !showChooser && (
        <button type="button" onClick={() => setChooser('open')} className={`${BTN_SECONDARY} fixed bottom-24 left-4 z-[45] shadow-[0_3px_0_0_#000]`}>
          <LayoutGrid size={16} aria-hidden="true" /> {view.myRoomId ? 'Change room' : 'Choose a room'}
        </button>
      )}
      {showChooser && view && <RoomChooser view={view} onChoose={(roomId) => { b.send('choose', { roomId }); setChooser('closed'); }} onClose={() => setChooser('closed')} />}
      <ClosingBar view={view} now={b.now} />
      <BroadcastBanner view={view} />
      <MovingVeil line={b.moving} />
      {crew && <BreakoutPanel b={b} myId={myId} open={panel} onClose={() => setPanel(false)} />}
    </>
  );
}
