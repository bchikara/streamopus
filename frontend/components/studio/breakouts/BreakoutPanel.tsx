'use client';

import { useState } from 'react';
import { Sheet } from '@/components/cue/Sheet';
import { BTN_PRIMARY, BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, INPUT, LIST_CARD } from '@/components/tape/ui';
import { clockText, closingLine, timerLeft, whoIsWhere, type BreakoutView } from '@/lib/studio/breakouts';
import { AssignBoard, DraftActions, SetupForm, type SetupValues } from './BreakoutSetup';
import type { Breakouts } from './useBreakouts';

/**
 * The host's and producers' breakout rooms panel, a side sheet so the room
 * stays usable. Reference: Zoom's breakout rooms window (rooms with their
 * people, Join, Broadcast, Close all rooms with a 60 s countdown) and Meet's
 * panel with the timer on top. Three states: no rooms (make them), a draft
 * (place people, open), open (who is where, visit, broadcast, bring back).
 */

function Broadcast({ onSend }: { onSend: (text: string) => void }) {
  const [text, setText] = useState('');
  return (
    <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onSend(text); setText(''); } }}>
      <input className={INPUT} value={text} maxLength={200} onChange={(e) => setText(e.target.value)} placeholder="Message to all rooms" aria-label="Message to all rooms" data-testid="breakout-broadcast-input" />
      <button type="submit" className={BTN_PRIMARY_SM} data-testid="breakout-broadcast-send">Send</button>
    </form>
  );
}

function RoomList({ view, myId, onVisit }: { view: BreakoutView; myId: string; onVisit: (roomId: string | null) => void }) {
  const here = view.visiting?.[myId] ?? null;
  return (
    <div className={LIST_CARD}>
      {whoIsWhere(view).slice(1).map((g) => (
        <div key={g.roomId} className="px-4 py-3" data-testid="breakout-room-row">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{g.name}</span>
            {here === g.roomId
              ? <span className={CHIP}>You are here</span>
              : <button type="button" className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`} onClick={() => onVisit(g.roomId)}>Join</button>}
          </div>
          <p className="mt-1 truncate text-[13px] text-[#4A4E55]">{g.people.length ? g.people.map((p) => p.name).join(', ') : 'Nobody yet'}</p>
        </div>
      ))}
    </div>
  );
}

function OpenRooms({ b, myId }: { b: Breakouts; myId: string }) {
  const view = b.view as BreakoutView;
  const left = timerLeft(view, b.now);
  const closing = closingLine(view, b.now);
  return (
    <div className="grid gap-4">
      <p className="text-[14px] text-[#4A4E55]">{closing ?? (left !== null ? `${clockText(left)} left. Everyone comes back when the timer ends.` : 'Rooms are open. Nothing in them is recorded or streamed.')}</p>
      {view.mainLive && <p className="rounded-[14px] bg-[#F6F7F8] px-3 py-2 text-[14px]">The stream keeps going from the main room.</p>}
      <RoomList view={view} myId={myId} onVisit={(roomId) => b.send('visit', { roomId })} />
      {view.visiting?.[myId] && <button type="button" className={BTN_SECONDARY} onClick={() => b.send('visit', { roomId: null })}>Back to the main room</button>}
      <Broadcast onSend={(text) => b.send('broadcast', { text })} />
      <details>
        <summary className="cursor-pointer text-[14px] font-medium">Move people</summary>
        <div className="mt-3"><AssignBoard view={view} onMove={(userId, roomId) => b.send('move', { userId, roomId })} /></div>
      </details>
      {view.phase === 'open'
        ? <button type="button" className={BTN_PRIMARY} onClick={() => b.send('bring-back')} data-testid="breakout-bring-back">Bring everyone back</button>
        : <button type="button" className={BTN_SECONDARY} onClick={() => b.send('close')} data-testid="breakout-close-now">Close rooms now</button>}
    </div>
  );
}

export function BreakoutPanel({ b, myId, open, onClose }: { b: Breakouts; myId: string; open: boolean; onClose: () => void }) {
  const view = b.view;
  const save = (v: SetupValues) => b.send('setup', { rooms: v.rooms, allowChoose: v.allowChoose, minutes: v.minutes || null });
  return (
    <Sheet open={open} onClose={onClose} title="Breakout rooms" width="w-[min(400px,100vw)]">
      <div className="grid gap-5 p-4 font-tape text-black" data-testid="breakout-panel">
        {(!view || view.phase === 'draft') && <SetupForm key={view ? 'draft' : 'new'} view={view} onSave={save} />}
        {view?.phase === 'draft' && (
          <>
            <AssignBoard view={view} onMove={(userId, roomId) => b.send('move', { userId, roomId })} />
            <DraftActions view={view} onAssign={() => b.send('assign')} onOpen={() => b.send('open')} onDiscard={() => b.send('close')} />
          </>
        )}
        {view && view.phase !== 'draft' && <OpenRooms b={b} myId={myId} />}
      </div>
    </Sheet>
  );
}
