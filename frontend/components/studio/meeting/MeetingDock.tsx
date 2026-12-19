'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, FileText, Hand, MessageCircle, Monitor, MonitorOff, PhoneOff, Smile, Sparkles, Users } from 'lucide-react';
import EmojiReactionPicker from '@/components/studio/EmojiReactionPicker';
import { useConfirm } from '@/components/cue/ConfirmDialog';
import { CameraControl, DockButton, ITEM, MicControl, Popover, Signal, useCanShareScreen } from '@/components/studio/StudioControlBar';
import { FOCUS } from '@/components/tape/ui';

/**
 * The meeting's bottom bar: the guest dock's look (Google Meet's three
 * zones) with only what a meeting has. No Record, no scenes, no Go live: a
 * meeting keeps nothing but its transcript. "Transcribe me" is a plain
 * switch in the bar (Zoom puts its caption controls there), so stepping out
 * is one click and never buried in a menu.
 *
 * A plain call (mtg-plain-call) has no transcript and no assistant until the
 * host turns notes on, so those tabs and the "Transcribed" switch are not
 * there at all (Google Meet shows no notes control to attendees while notes are off).
 */

export type MeetingPanel = 'transcript' | 'assistant' | 'people' | 'chat';

const TABS: ReadonlyArray<{ id: MeetingPanel; label: string; Icon: typeof Users }> = [
  { id: 'transcript', label: 'Transcript', Icon: FileText },
  { id: 'assistant', label: 'Assistant', Icon: Sparkles },
  { id: 'people', label: 'People', Icon: Users },
  { id: 'chat', label: 'Chat', Icon: MessageCircle },
];

/** The panels a call shows: without notes, only People and Chat. */
export const tabsFor = (notes: boolean): ReadonlyArray<MeetingPanel> => TABS.filter((t) => notes || (t.id !== 'transcript' && t.id !== 'assistant')).map((t) => t.id);

export function MeetingTabs({ panel, onPanel, peopleCount, unread, notes = true }: { panel: MeetingPanel | null; onPanel: (p: MeetingPanel) => void; peopleCount: number; unread: number; notes?: boolean }) {
  const shown = tabsFor(notes);
  return (
    <div role="tablist" aria-label="Meeting panels" className="flex items-end gap-2">
      {TABS.filter((t) => shown.includes(t.id)).map(({ id, label, Icon }) => {
        const on = panel === id;
        const badge = id === 'chat' && unread > 0 ? String(Math.min(unread, 9)) : null;
        return (
          <button key={id} type="button" role="tab" aria-selected={on} aria-label={label} onClick={() => onPanel(id)} className={`relative flex flex-col items-center gap-1 rounded-full ${FOCUS}`}>
            <span className={`grid h-11 w-11 place-items-center rounded-full border-[1.5px] transition-colors ${on ? 'border-black bg-black text-white' : 'border-black/15 bg-white text-black hover:border-black'}`}><Icon size={19} aria-hidden /></span>
            <span className="hidden whitespace-nowrap text-[11px] font-medium leading-none text-[#4A4E55] sm:block">{label}{id === 'people' ? ` · ${peopleCount}` : ''}</span>
            {badge && <span aria-hidden className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full border-[1.5px] border-black bg-[#C7F000] px-1 text-[11px] font-bold">{badge}</span>}
          </button>
        );
      })}
    </div>
  );
}

function LeaveMeeting({ isHost, onLeave, onEnd, notes }: { isHost: boolean; onLeave: () => void; onEnd: () => void; notes: boolean }) {
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [open, setOpen] = useState(false);
  const leave = () => { setOpen(false); onLeave(); router.push('/dashboard'); };
  const end = async () => {
    setOpen(false);
    const ok = await confirm({ title: 'End this meeting for everyone?', body: notes ? 'The room closes for everyone. The transcript is saved to your Library.' : 'The room closes for everyone.', confirmLabel: 'End meeting' });
    if (ok) onEnd();
  };
  if (!isHost) return <DockButton label="Leave" danger icon={<PhoneOff size={19} />} onClick={leave} title="Leave the meeting" />;
  return (
    <div className="relative">
      {dialog}
      <DockButton label="End" danger icon={<PhoneOff size={19} />} onClick={() => setOpen((v) => !v)} title="Leave or end the meeting">
        <Popover open={open} onClose={() => setOpen(false)} align="right">
          <button type="button" role="menuitem" className={ITEM} onClick={leave}><ArrowLeft size={16} /> <span><b className="block font-semibold">Leave</b><span className="text-[12px] text-[#4A4E55]">The meeting goes on without you</span></span></button>
          <button type="button" role="menuitem" className={`${ITEM} text-[#C42A14]`} onClick={() => void end()}><PhoneOff size={16} /> <span><b className="block font-semibold">End meeting</b><span className="text-[12px]">{notes ? 'Closes the room, saves the transcript' : 'Closes the room for everyone'}</span></span></button>
        </Popover>
      </DockButton>
    </div>
  );
}

export interface MeetingDockProps {
  isHost: boolean;
  mic: { on: boolean; stream: MediaStream | null; toggle: () => void };
  camera: { on: boolean; toggle: () => void };
  share: { on: boolean; start: () => void; stop: () => void };
  hand: { up: boolean; toggle: () => void };
  speakers: { devices: MediaDeviceInfo[]; selected: string; select: (id: string) => void; menuOpen: boolean; setMenuOpen: (v: boolean) => void };
  transcribed: { on: boolean; toggle: () => void };
  /** False in a plain call: no transcript or assistant controls. */
  notes: boolean;
  connection: { quality: string; state: string; rtt?: number; loss?: number };
  panel: MeetingPanel | null;
  onPanel: (p: MeetingPanel) => void;
  peopleCount: number;
  unread: number;
  onLeave: () => void;
  onEnd: () => void;
  /** Reactions (large meetings float them up the side, components/studio/meeting/large/ReactionsLayer.tsx). */
  onReact?: (emoji: string) => void;
}

export function MeetingDock(p: MeetingDockProps) {
  const canShare = useCanShareScreen();
  const [camMenu, setCamMenu] = useState(false);
  const [reacting, setReacting] = useState(false);
  return (
    <footer className="relative z-20 flex items-end justify-center gap-3 px-2 pb-[max(env(safe-area-inset-bottom),12px)] pt-2 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:px-5 sm:pb-4">
      <div className="hidden min-w-0 items-center gap-3 self-center lg:flex">
        <Signal quality={p.connection.quality} state={p.connection.state} rtt={p.connection.rtt} loss={p.connection.loss} />
      </div>
      <div className="flex max-w-full items-center gap-1.5 justify-self-center rounded-[28px] border-2 border-black bg-white px-2.5 py-2 shadow-[0_4px_0_0_#000] sm:items-end sm:gap-3 sm:px-5 sm:pb-2 sm:pt-2.5">
        <MicControl micStream={p.mic.stream} isMicOn={p.mic.on} onToggleMic={p.mic.toggle} isRecording={false}
          showSpeakerMenu={p.speakers.menuOpen} setShowSpeakerMenu={p.speakers.setMenuOpen}
          audioOutputDevices={p.speakers.devices} selectedSpeaker={p.speakers.selected} onSelectSpeaker={p.speakers.select} />
        <CameraControl isCameraOn={p.camera.on} onToggleCamera={p.camera.toggle} isRecording={false} open={camMenu} setOpen={setCamMenu} />
        {(canShare || p.share.on) && (
          <DockButton label={p.share.on ? 'Stop share' : 'Share'} active={p.share.on} pressed={p.share.on} onClick={p.share.on ? p.share.stop : p.share.start}
            icon={p.share.on ? <MonitorOff size={19} /> : <Monitor size={19} />} />
        )}
        <DockButton label={p.hand.up ? 'Lower hand' : 'Raise hand'} active={p.hand.up} pressed={p.hand.up} onClick={p.hand.toggle} icon={<Hand size={19} />} />
        {p.onReact && (
          <DockButton label="React" icon={<Smile size={19} />} onClick={() => setReacting((v) => !v)} active={reacting} pressed={reacting}>
            <EmojiReactionPicker isOpen={reacting} onClose={() => setReacting(false)} onSelectEmoji={(e) => { p.onReact?.(e); setReacting(false); }} />
          </DockButton>
        )}
        {p.notes && <DockButton label={p.transcribed.on ? 'Transcribed' : 'Not transcribed'} active={p.transcribed.on} pressed={p.transcribed.on} onClick={p.transcribed.toggle}
          title={p.transcribed.on ? 'Stop transcribing my mic' : 'Transcribe my mic again'}
          name={p.transcribed.on ? 'Transcribed, stop transcribing my mic' : 'Not transcribed, transcribe my mic again'} icon={<FileText size={19} />} />}
        <MeetingTabs panel={p.panel} onPanel={p.onPanel} peopleCount={p.peopleCount} unread={p.unread} notes={p.notes} />
        <span className="mx-0.5 hidden h-10 w-px self-center bg-black/10 sm:block" aria-hidden />
        <LeaveMeeting isHost={p.isHost} onLeave={p.onLeave} onEnd={p.onEnd} notes={p.notes} />
      </div>
      <div className="hidden sm:block" aria-hidden />
    </footer>
  );
}
