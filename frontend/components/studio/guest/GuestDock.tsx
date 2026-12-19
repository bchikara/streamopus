'use client';

import { useState } from 'react';
import type { Socket } from 'socket.io-client';
import { AudioLines, BadgeInfo, Eye, EyeOff, Hand, RefreshCw, Keyboard, MessageCircle, Mic, Monitor, MonitorOff, MoreHorizontal, Settings, Smile, Users, Video, Vote } from 'lucide-react';
import EmojiReactionPicker from '@/components/studio/EmojiReactionPicker';
import { SHORTCUTS_EVENT } from '@/components/studio/StudioShortcuts';
import {
  CameraControl, DockButton, ITEM, LeaveControl, MicControl, Popover, Signal, useCanShareScreen,
} from '@/components/studio/StudioControlBar';
import { FOCUS } from '@/components/tape/ui';
import type { Place } from '@/lib/studio/routing';
import { useFlipCamera } from '@/components/studio/useFlipCamera';

/**
 * The guest's bottom bar, in Google Meet's three zones: where you are on the
 * left, your own controls in the middle, the side panels on the right (Meet
 * and Zoom keep People and Chat beside the call controls, with an unread dot
 * on Chat). Only a guest's own controls: no Record, no Mark, no notes, no
 * scenes. The look matches the host's dock so the studio reads as one product.
 */

export type GuestPanel = 'people' | 'chat' | 'interact' | 'sound';

interface GuestDockProps {
  sessionId: string;
  socket: Socket | null;
  place: Place | null;
  recording: boolean;
  mic: { on: boolean; stream: MediaStream | null; toggle: () => void };
  camera: { on: boolean; toggle: () => void; stream?: MediaStream | null };
  share: { on: boolean; start: () => void; stop: () => void };
  hand: { up: boolean; toggle: () => void };
  speakers: { devices: MediaDeviceInfo[]; selected: string; select: (id: string) => void; menuOpen: boolean; setMenuOpen: (v: boolean) => void };
  onReact: (emoji: string) => void;
  selfHidden: boolean;
  onToggleSelf: () => void;
  onSettings: () => void;
  /** "Your title on screen" (guest/OwnTitle.tsx). */
  onTitle: () => void;
  connection: { quality: string; state: string; rtt?: number; loss?: number };
  panel: GuestPanel | null;
  onPanel: (p: GuestPanel) => void;
  peopleCount: number;
  unread: number;
  /** An open poll this guest has not answered: a dot on the Q&A tab instead of a pop-up over the stage. */
  pollWaiting?: boolean;
  leave: () => void;
  notify: (type: 'success' | 'error' | 'info' | 'warning', message: string, duration?: number) => void;
}

const TABS: ReadonlyArray<{ id: GuestPanel; label: string; Icon: typeof Users }> = [
  { id: 'people', label: 'People', Icon: Users },
  { id: 'chat', label: 'Chat', Icon: MessageCircle },
  { id: 'interact', label: 'Q&A', Icon: Vote },
  // Your mic processing and voice effect (components/studio/voice).
  { id: 'sound', label: 'Voice', Icon: AudioLines },
];

/** People and Chat. `compact` is the phone version, a small row over the stage's corner (Meet's mobile call screen). */
export function GuestPanelTabs({ panel, onPanel, peopleCount, unread, pollWaiting = false, compact = false }: Pick<GuestDockProps, 'panel' | 'onPanel' | 'peopleCount' | 'unread' | 'pollWaiting'> & { compact?: boolean }) {
  return (
    <div role="tablist" aria-label="Studio panels" className={compact ? 'flex gap-0.5 rounded-full border-2 border-black bg-white p-0.5' : 'flex items-end gap-2'}>
      {TABS.map(({ id, label, Icon }) => {
        const on = panel === id;
        const badge = id === 'chat' && unread > 0 ? String(Math.min(unread, 9)) + (unread > 9 ? '+' : '') : id === 'interact' && pollWaiting && !on ? '1' : null;
        return (
          <button key={id} type="button" role="tab" aria-selected={on} aria-label={label} onClick={() => onPanel(id)}
            title={id === 'people' ? `People (${peopleCount})` : id === 'interact' ? (pollWaiting ? 'Polls and Q&A, a poll is open' : 'Polls and Q&A') : unread > 0 ? `Chat, ${unread} new` : 'Chat'}
            className={`relative flex flex-col items-center gap-1 rounded-full ${FOCUS} ${compact ? `h-11 w-11 justify-center ${on ? 'bg-black text-white' : 'text-black'}` : ''}`}>
            <span className={compact ? '' : `grid h-11 w-11 place-items-center rounded-full border-[1.5px] transition-colors ${on ? 'border-black bg-black text-white' : 'border-black/15 bg-white text-black hover:border-black'}`}>
              <Icon size={compact ? 18 : 19} aria-hidden="true" />
            </span>
            {!compact && <span className="whitespace-nowrap text-[11px] font-medium leading-none text-[#4A4E55]">{label}{id === 'people' ? ` · ${peopleCount}` : ''}</span>}
            {badge && <span aria-hidden="true" className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full border-[1.5px] border-black bg-[#C7F000] px-1 text-[11px] font-bold text-black">{badge}</span>}
          </button>
        );
      })}
    </div>
  );
}

function GuestMore({ selfHidden, onToggleSelf, onSettings, onTitle, onOpenMic, onOpenCamera, flip }: Pick<GuestDockProps, 'selfHidden' | 'onToggleSelf' | 'onSettings' | 'onTitle'> & { onOpenMic: () => void; onOpenCamera: () => void; flip: { label: string; flip: () => void } | null }) {
  const [open, setOpen] = useState(false);
  const pick = (fn: () => void) => () => { setOpen(false); fn(); };
  return (
    <DockButton label="More" icon={<MoreHorizontal size={19} />} onClick={() => setOpen((v) => !v)} pressed={open}>
      <Popover open={open} onClose={() => setOpen(false)}>
        {/* Phones and touch screens get no small device arrows: their menus live here (Meet mobile's "More"). */}
        <button type="button" role="menuitem" className={`${ITEM} [@media(min-width:640px)_and_(pointer:fine)]:hidden`} onClick={pick(onOpenMic)}><Mic size={16} /> Microphone and speaker</button>
        <button type="button" role="menuitem" className={`${ITEM} [@media(min-width:640px)_and_(pointer:fine)]:hidden`} onClick={pick(onOpenCamera)}><Video size={16} /> Camera and effects</button>
        {/* Phones with a front and a back camera: one tap to flip (FaceTime, Meet mobile). */}
        {flip && <button type="button" role="menuitem" className={ITEM} onClick={pick(flip.flip)}><RefreshCw size={16} /> {flip.label}</button>}
        <button type="button" role="menuitem" className={ITEM} onClick={pick(onTitle)}><BadgeInfo size={16} /> Your title on screen</button>
        <button type="button" role="menuitem" className={ITEM} onClick={pick(onSettings)}><Settings size={16} /> Settings</button>
        <button type="button" role="menuitem" className={ITEM} onClick={pick(onToggleSelf)}>
          {selfHidden ? <Eye size={16} /> : <EyeOff size={16} />} {selfHidden ? 'Show my video to me' : 'Hide my video from me'}
        </button>
        <button type="button" role="menuitem" className={`${ITEM} hidden sm:flex`} onClick={pick(() => window.dispatchEvent(new Event(SHORTCUTS_EVENT)))}>
          <Keyboard size={16} /> Keyboard shortcuts
        </button>
      </Popover>
    </DockButton>
  );
}

/** Where the guest is, said once: on stage (seen and heard) or backstage (waiting, not recorded). */
function PlaceChip({ place }: { place: Place | null }) {
  if (place !== 'stage' && place !== 'backstage') return null;
  const stage = place === 'stage';
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border-[1.5px] px-3 py-1 text-[13px] font-medium ${stage ? 'border-black bg-[#C7F000] text-black' : 'border-black/15 bg-white text-[#4A4E55]'}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${stage ? 'bg-black' : 'bg-black/30'}`} aria-hidden="true" />
      {stage ? 'On stage' : 'Backstage'}
    </span>
  );
}

export function GuestDock(p: GuestDockProps) {
  const canShare = useCanShareScreen();
  const [reacting, setReacting] = useState(false);
  const [camMenu, setCamMenu] = useState(false);
  // Not while recording: a take never changes camera halfway (same rule as the camera list).
  const flipper = useFlipCamera(p.camera.stream ?? null);
  const flip = p.camera.on && !p.recording ? flipper : null;
  return (
    <footer className="relative z-20 flex items-end justify-center gap-3 pb-[max(env(safe-area-inset-bottom),12px)] pl-[max(env(safe-area-inset-left),8px)] pr-[max(env(safe-area-inset-right),8px)] pt-2 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:pb-4 sm:pl-[max(env(safe-area-inset-left),20px)] sm:pr-[max(env(safe-area-inset-right),20px)] [@media(max-height:480px)]:pb-[max(env(safe-area-inset-bottom),6px)] [@media(max-height:480px)]:pt-1">
      <div className="hidden min-w-0 items-center gap-3 self-center lg:flex">
        <PlaceChip place={p.place} />
        <Signal quality={p.connection.quality} state={p.connection.state} rtt={p.connection.rtt} loss={p.connection.loss} />
      </div>

      <div className="flex max-w-full items-center gap-1.5 justify-self-center rounded-[28px] border-2 border-black bg-white px-2.5 py-2 shadow-[0_4px_0_0_#000] max-sm:gap-1 max-sm:px-2 sm:items-end sm:gap-3 sm:px-5 sm:pb-2 sm:pt-2.5">
        <MicControl micStream={p.mic.stream} isMicOn={p.mic.on} onToggleMic={p.mic.toggle} isRecording={p.recording}
          showSpeakerMenu={p.speakers.menuOpen} setShowSpeakerMenu={p.speakers.setMenuOpen}
          audioOutputDevices={p.speakers.devices} selectedSpeaker={p.speakers.selected} onSelectSpeaker={p.speakers.select} />
        <CameraControl isCameraOn={p.camera.on} onToggleCamera={p.camera.toggle} isRecording={p.recording} open={camMenu} setOpen={setCamMenu} />
        {(canShare || p.share.on) && (
          <DockButton label={p.share.on ? 'Stop share' : 'Share'} active={p.share.on} pressed={p.share.on}
            onClick={p.share.on ? p.share.stop : p.share.start} title={p.share.on ? 'Stop sharing your screen' : 'Share your screen'}
            icon={p.share.on ? <MonitorOff size={19} /> : <Monitor size={19} />} />
        )}
        <DockButton label={p.hand.up ? 'Lower hand' : 'Raise hand'} active={p.hand.up} pressed={p.hand.up} onClick={p.hand.toggle} icon={<Hand size={19} />} />
        <DockButton label="React" icon={<Smile size={19} />} onClick={() => setReacting((v) => !v)} active={reacting} pressed={reacting}>
          <EmojiReactionPicker isOpen={reacting} onClose={() => setReacting(false)} onSelectEmoji={p.onReact} />
        </DockButton>
        <GuestMore selfHidden={p.selfHidden} onToggleSelf={p.onToggleSelf} onSettings={p.onSettings} onTitle={p.onTitle}
          onOpenMic={() => p.speakers.setMenuOpen(true)} onOpenCamera={() => setCamMenu(true)} flip={flip} />
        {/* People and Chat sit in the bar itself (Zoom, Meet's bar), never in a screen corner where other UI can cover them. */}
        <span className="hidden sm:contents">
          <GuestPanelTabs panel={p.panel} onPanel={p.onPanel} peopleCount={p.peopleCount} unread={p.unread} pollWaiting={p.pollWaiting} />
        </span>
        <span className="mx-0.5 hidden h-10 w-px self-center bg-black/10 sm:block" aria-hidden="true" />
        <span className="lg:hidden"><Signal quality={p.connection.quality} state={p.connection.state} rtt={p.connection.rtt} loss={p.connection.loss} /></span>
        <LeaveControl isHost={false} leaveSession={p.leave} socket={p.socket} sessionId={p.sessionId} onShowToast={p.notify} />
      </div>

      <div className="hidden sm:block" aria-hidden="true" />
    </footer>
  );
}
