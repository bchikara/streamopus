'use client';

import { useState } from 'react';
import { ArrowLeft, LayoutGrid } from 'lucide-react';
import { BTN_SECONDARY, CHIP } from '@/components/tape/ui';
import { canChoose, clockText, roomName, roomsRunning, timerLeft, type BreakoutView } from '@/lib/studio/breakouts';
import type { Breakouts } from '@/components/studio/breakouts/useBreakouts';
import { BreakoutPanel } from '@/components/studio/breakouts/BreakoutPanel';
import { BroadcastBanner, ClosingBar, MovingVeil, RoomChooser } from '@/components/studio/breakouts/BreakoutNotices';

/**
 * Breakout rooms inside a meeting (live-large-meetings phase 2), on the
 * webinar breakouts' server rules and surfaces (components/studio/breakouts).
 * References: Zoom and Teams, where a breakout room is a full meeting with
 * the same gallery and controls, only labelled with the room's name and time
 * left; Zoom's "Moving you to <room>" transition, its broadcast banner and its
 * 60 second closing bar; Meet's side panel with the timer on top. So unlike
 * the studio (BreakoutStage covers the studio with a small grid), the meeting
 * room itself moves: the gallery, dock and transcript follow you into the
 * room. One calm chip says where you are; nothing blocks the room.
 */

const SMALL = `${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`;

/** "Design · 4:05 left · Not recorded", while you are in a breakout room. */
export function RoomChip({ view, now }: { view: BreakoutView | null; now: number }) {
  if (!roomsRunning(view) || !view?.myRoomId) return null;
  const left = timerLeft(view, now);
  return (
    <span className={`${CHIP} !text-black`} data-testid="meeting-room-chip" role="status">
      <span className="font-semibold" data-testid="breakout-room-name">{roomName(view, view.myRoomId)}</span>
      {left !== null && <span data-testid="breakout-timer"> · {clockText(left)} left</span>}
      <span> · Not recorded</span>
    </span>
  );
}

/** The host's and co-hosts' way into the rooms panel, and back to the main room while visiting. */
export function RoomButtons({ b, myId, onPanel }: { b: Breakouts; myId: string; onPanel: () => void }) {
  const view = b.view;
  const left = timerLeft(view, b.now);
  const visiting = Boolean(view?.visiting?.[myId]);
  return (
    <>
      <button type="button" className={SMALL} onClick={onPanel} data-testid="meeting-breakouts">
        <LayoutGrid size={14} aria-hidden="true" />
        {roomsRunning(view) ? `Rooms open${left !== null ? ` · ${clockText(left)}` : ''}` : 'Breakout rooms'}
      </button>
      {visiting && (
        <button type="button" className={SMALL} onClick={() => b.send('visit', { roomId: null })} data-testid="breakout-back">
          <ArrowLeft size={14} aria-hidden="true" /> Main room
        </button>
      )}
    </>
  );
}

/** A guest picks a room while choosing is on: the chooser opens once by itself, then from a small pill. */
function Chooser({ b }: { b: Breakouts }) {
  const view = b.view;
  const [state, setState] = useState<'auto' | 'open' | 'closed'>('auto');
  if (!view || !canChoose(view)) return null;
  const show = state === 'open' || (state === 'auto' && !view.myRoomId);
  if (show) return <RoomChooser view={view} onChoose={(roomId) => { b.send('choose', { roomId }); setState('closed'); }} onClose={() => setState('closed')} />;
  return (
    <button type="button" onClick={() => setState('open')} className={`${BTN_SECONDARY} fixed bottom-24 left-4 z-[45] shadow-[0_3px_0_0_#000]`}>
      <LayoutGrid size={16} aria-hidden="true" /> {view.myRoomId ? 'Change room' : 'Choose a room'}
    </button>
  );
}

/** The notices every role sees, the guest's chooser, and the crew's panel. */
export function MeetingBreakouts({ b, crew, myId, panel, onClosePanel }: { b: Breakouts; crew: boolean; myId: string; panel: boolean; onClosePanel: () => void }) {
  return (
    <>
      <ClosingBar view={b.view} now={b.now} />
      <BroadcastBanner view={b.view} />
      <MovingVeil line={b.moving} />
      {!crew && <Chooser b={b} />}
      {crew && <BreakoutPanel b={b} myId={myId} open={panel} onClose={onClosePanel} />}
    </>
  );
}
