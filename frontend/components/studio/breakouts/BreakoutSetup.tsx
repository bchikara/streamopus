'use client';

import { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { BTN_PRIMARY, BTN_SECONDARY, FOCUS, INPUT, LIST_CARD } from '@/components/tape/ui';
import { defaultRoomNames, whoIsWhere, type BreakoutView } from '@/lib/studio/breakouts';

/**
 * Making the rooms and placing people. Reference: Zoom's "Create breakout
 * rooms" (number of rooms; assign automatically, manually, or let people
 * choose) and Meet's room list with a timer. Defaults: 2 rooms, automatic
 * split, no timer, so two clicks open rooms.
 */

const TIMERS = [0, 5, 10, 15, 20, 30, 45, 60];
const SELECT = `rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[14px] ${FOCUS}`;

export interface SetupValues { rooms: string[]; allowChoose: boolean; minutes: number }

function initial(view: BreakoutView | null): SetupValues {
  if (!view) return { rooms: defaultRoomNames(2), allowChoose: false, minutes: 0 };
  return { rooms: view.rooms.map((r) => r.name), allowChoose: view.allowChoose, minutes: view.durationMs ? Math.round(view.durationMs / 60_000) : 0 };
}

function RoomCount({ count, onChange }: { count: number; onChange: (n: number) => void }) {
  const step = `grid h-9 w-9 place-items-center rounded-full border-[1.5px] border-black bg-white hover:bg-[#F6F7F8] disabled:opacity-40 ${FOCUS}`;
  return (
    <div className="flex items-center gap-3">
      <span className="flex-1 text-[15px] font-medium">Rooms</span>
      <button type="button" className={step} aria-label="One room fewer" disabled={count <= 1} onClick={() => onChange(count - 1)}><Minus size={16} /></button>
      <span className="w-6 text-center text-[16px] font-semibold" data-testid="breakout-count">{count}</span>
      <button type="button" className={step} aria-label="One room more" disabled={count >= 20} onClick={() => onChange(count + 1)}><Plus size={16} /></button>
    </div>
  );
}

export function SetupForm({ view, onSave }: { view: BreakoutView | null; onSave: (v: SetupValues) => void }) {
  const [v, setV] = useState<SetupValues>(() => initial(view));
  const resize = (n: number) => setV((cur) => ({ ...cur, rooms: Array.from({ length: n }, (_, i) => cur.rooms[i] ?? `Room ${i + 1}`) }));
  return (
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); onSave(v); }}>
      <RoomCount count={v.rooms.length} onChange={resize} />
      <div className="grid gap-2">
        {v.rooms.map((name, i) => (
          <input key={i} className={INPUT} value={name} maxLength={40} aria-label={`Name of room ${i + 1}`}
            onChange={(e) => setV((cur) => ({ ...cur, rooms: cur.rooms.map((n, j) => (j === i ? e.target.value : n)) }))} />
        ))}
      </div>
      <label className="flex items-center gap-3 text-[15px]">
        <input type="checkbox" className="h-5 w-5 accent-black" checked={v.allowChoose} onChange={(e) => setV((cur) => ({ ...cur, allowChoose: e.target.checked }))} />
        Let people choose their room
      </label>
      <label className="flex items-center gap-3 text-[15px]">
        <span className="flex-1">Timer</span>
        <select className={SELECT} value={v.minutes} onChange={(e) => setV((cur) => ({ ...cur, minutes: Number(e.target.value) }))} aria-label="Timer">
          {TIMERS.map((m) => <option key={m} value={m}>{m === 0 ? 'No timer' : `${m} minutes`}</option>)}
        </select>
      </label>
      <button type="submit" className={BTN_SECONDARY} data-testid="breakout-save">{view ? 'Save rooms' : 'Make rooms'}</button>
    </form>
  );
}

/** Who is where, with a move menu per guest. */
export function AssignBoard({ view, onMove }: { view: BreakoutView; onMove: (userId: string, roomId: string | null) => void }) {
  const groups = whoIsWhere(view);
  return (
    <div className="grid gap-3" data-testid="breakout-board">
      {groups.map((g) => (
        <section key={g.roomId ?? 'main'} className={LIST_CARD} aria-label={g.name}>
          <h3 className="flex items-center justify-between px-4 py-2.5 text-[14px] font-semibold">
            {g.name}<span className="text-[13px] font-normal text-[#4A4E55]">{g.people.length}</span>
          </h3>
          {g.people.map((p) => (
            <div key={p.userId} className="flex items-center gap-2 px-4 py-2">
              <span className="min-w-0 flex-1 truncate text-[14px]">{p.name}</span>
              <select className={SELECT} aria-label={`Move ${p.name}`} value={g.roomId ?? ''} onChange={(e) => onMove(p.userId, e.target.value || null)}>
                <option value="">Main room</option>
                {view.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

export function DraftActions({ view, onAssign, onOpen, onDiscard }: { view: BreakoutView; onAssign: () => void; onOpen: () => void; onDiscard: () => void }) {
  const none = (view.guests ?? []).length === 0;
  return (
    <div className="grid gap-2">
      {view.mainLive && <p className="rounded-[14px] bg-[#F6F7F8] px-3 py-2 text-[14px]">You are live. The stream keeps going from the main room; people in breakout rooms are not on it.</p>}
      <button type="button" className={BTN_SECONDARY} onClick={onAssign} disabled={none} data-testid="breakout-auto">Assign automatically</button>
      <button type="button" className={BTN_PRIMARY} onClick={onOpen} data-testid="breakout-open">Open rooms</button>
      <button type="button" className="text-[14px] text-[#4A4E55] underline" onClick={onDiscard}>Discard rooms</button>
    </div>
  );
}
