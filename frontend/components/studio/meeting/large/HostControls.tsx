'use client';

import { useState } from 'react';
import { Check, Circle, Hand, Lock, MicOff, Mic, Star, UserMinus, VideoOff, X } from 'lucide-react';
import { useConfirm } from '@/components/cue/ConfirmDialog';
import { Switch } from '@/components/tape/settings/parts';
import { BTN_SECONDARY, FOCUS } from '@/components/tape/ui';
import type { Knocker } from '@/lib/meeting/large/roomApi';
import type { MeetingRoomView } from './useMeetingRoom';

/**
 * The host's and co-hosts' controls for a large meeting, inside People
 * (Zoom's Participants panel: Mute all at the bottom, the Security menu's
 * Lock and Enable waiting room; Teams' lobby list with Admit / Deny / Admit
 * all). Every control answers in place with a calm line on failure; nothing
 * blocks the room. Destructive ones (Remove) confirm first.
 */

const ICON = `grid h-8 w-8 shrink-0 place-items-center rounded-full text-black hover:bg-[#F6F7F8] max-sm:h-11 max-sm:w-11 ${FOCUS}`;

export interface RoomActions {
  muteAll: () => void;
  videoOffAll: () => void;
  mute: (id: string) => void;
  askUnmute: (id: string) => void;
  videoOff: (id: string) => void;
  remove: (id: string) => void;
  spotlight: (id: string | null) => void;
  lowerHand: (id: string) => void;
  notify: (message: string) => void;
}

export function RoomSwitches({ room, actions }: { room: MeetingRoomView; actions: RoomActions }) {
  const say = (p: Promise<string | null>) => { void p.then((m) => { if (m) actions.notify(m); }); };
  return (
    <section aria-label="Meeting controls" className="space-y-2 rounded-[16px] border-[1.5px] border-black bg-white p-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${BTN_SECONDARY} !py-1 !text-[13px]`} onClick={actions.muteAll}><MicOff size={14} aria-hidden /> Mute all</button>
        <button type="button" className={`${BTN_SECONDARY} !py-1 !text-[13px]`} onClick={actions.videoOffAll}><VideoOff size={14} aria-hidden /> Stop all video</button>
        <button type="button" aria-pressed={room.room.recording} className={`${BTN_SECONDARY} !py-1 !text-[13px] ${room.room.recording ? '!border-[#FF3B1F] !text-[#C42A14]' : ''}`} onClick={() => say(room.record(!room.room.recording))}>
          <Circle size={12} aria-hidden className={room.room.recording ? 'fill-[#FF3B1F] text-[#FF3B1F]' : ''} /> {room.room.recording ? 'Stop recording' : 'Record'}
        </button>
      </div>
      <div className="flex items-center gap-3">
        <Lock size={15} aria-hidden />
        <div className="min-w-0 flex-1"><p className="text-[14px] font-medium">Lock meeting</p>{room.room.locked && <p className="text-[12px] text-[#4A4E55]">Nobody new can join, not even to wait.</p>}</div>
        <Switch on={room.room.locked} label="Lock meeting" onChange={(on) => say(room.setLocked(on))} />
      </div>
      <div className="flex items-center gap-3">
        <Hand size={15} aria-hidden />
        <div className="min-w-0 flex-1"><p className="text-[14px] font-medium">Waiting room</p><p className="text-[12px] text-[#4A4E55]">{room.room.waitingRoom ? 'You let each new person in.' : 'People with the link join at once.'}</p></div>
        <Switch on={room.room.waitingRoom} label="Waiting room" onChange={(on) => say(room.setWaitingRoom(on))} />
      </div>
    </section>
  );
}

export function WaitingList({ waiting, room, notify }: { waiting: Knocker[]; room: MeetingRoomView; notify: (m: string) => void }) {
  const { confirm, dialog } = useConfirm();
  if (waiting.length === 0) return null;
  const say = (p: Promise<string | null>) => { void p.then((m) => { if (m) notify(m); }); };
  // Clearing turns everyone away for good in this meeting, so it asks first.
  const clear = async () => {
    const ok = await confirm({ title: `Deny all ${waiting.length} waiting?`, body: 'They are told the host did not let them in, and cannot knock again in this meeting.', confirmLabel: 'Deny all' });
    if (ok) say(room.deny('all'));
  };
  return (
    <section aria-label="Waiting to join" data-testid="meeting-waiting" className="rounded-[16px] border-[1.5px] border-black bg-[#F6F7F8]">
      {dialog}
      <div className="flex items-center justify-between px-3 pt-2.5">
        <p className="text-[13px] font-semibold">Waiting ({waiting.length})</p>
        <span className="flex gap-1.5">
          <button type="button" className={`${BTN_SECONDARY} !py-0.5 !text-[12px]`} onClick={() => void clear()}>Deny all</button>
          <button type="button" className={`${BTN_SECONDARY} !py-0.5 !text-[12px]`} onClick={() => say(room.admit('all'))}>Admit all</button>
        </span>
      </div>
      <ul className="divide-y divide-black/10">
        {waiting.slice(0, 50).map((k) => (
          <li key={k.userId} className="flex items-center gap-2 px-3 py-2">
            <span className="min-w-0 flex-1 truncate text-[14px]">
              {k.name}
              {k.role === 'producer' && <span className="ml-1.5 rounded-full border-[1.5px] border-black px-1.5 py-px text-[11px] font-semibold" title="Came by the co-host link or a co-host invite">Co-host</span>}
            </span>
            <button type="button" className={ICON} aria-label={`Admit ${k.name}`} onClick={() => say(room.admit([k.userId]))}><Check size={16} aria-hidden /></button>
            <button type="button" className={ICON} aria-label={`Deny ${k.name}`} onClick={() => say(room.deny(k.userId))}><X size={16} aria-hidden /></button>
          </li>
        ))}
      </ul>
      {waiting.length > 50 && <p className="px-3 pb-2 text-[12px] text-[#4A4E55]">and {waiting.length - 50} more. Admit all lets everyone in.</p>}
    </section>
  );
}

export interface RowPerson { id: string; name: string; role: 'host' | 'producer' | 'guest'; micOn: boolean; cameraOn: boolean }

/** A person's controls for the host: mute or ask to unmute, stop video, spotlight, remove. */
export function RowActions({ who, spotlit, actions, canAct }: { who: RowPerson; spotlit: boolean; actions: RoomActions; canAct: boolean }) {
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  if (!canAct) return null;
  const remove = async () => {
    setBusy(true);
    const ok = await confirm({ title: `Remove ${who.name}?`, body: 'They leave the meeting now and cannot come back with the link.', confirmLabel: 'Remove' });
    setBusy(false);
    if (ok) actions.remove(who.id);
  };
  return (
    <span className="flex shrink-0 items-center">
      {dialog}
      {who.micOn
        ? <button type="button" className={ICON} aria-label={`Mute ${who.name}`} onClick={() => actions.mute(who.id)}><Mic size={15} aria-hidden /></button>
        : who.role === 'guest' && <button type="button" className={ICON} aria-label={`Ask ${who.name} to unmute`} onClick={() => actions.askUnmute(who.id)}><MicOff size={15} aria-hidden /></button>}
      {who.cameraOn && <button type="button" className={ICON} aria-label={`Stop ${who.name}'s video`} onClick={() => actions.videoOff(who.id)}><VideoOff size={15} aria-hidden /></button>}
      <button type="button" className={ICON} aria-pressed={spotlit} aria-label={spotlit ? `Stop spotlighting ${who.name}` : `Spotlight ${who.name}`} onClick={() => actions.spotlight(spotlit ? null : who.id)}>
        <Star size={15} aria-hidden className={spotlit ? 'fill-[#C7F000]' : ''} />
      </button>
      {who.role !== 'host' && <button type="button" disabled={busy} className={ICON} aria-label={`Remove ${who.name}`} onClick={() => void remove()}><UserMinus size={15} aria-hidden /></button>}
    </span>
  );
}
