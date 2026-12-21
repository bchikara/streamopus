'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import type { Socket } from 'socket.io-client';
import {
  ArrowLeft, ChevronUp, EyeOff, Eye, FileText, Flag, Hand, Keyboard, Mic, MicOff, Monitor, MonitorOff, MonitorUp,
  MoreHorizontal, PhoneOff, Play, Smile, Video, VideoOff,
  FlipHorizontal, LayoutGrid, Lock, Smartphone, Sparkles,
} from 'lucide-react';

import EmojiReactionPicker from '@/components/studio/EmojiReactionPicker';
import { useConfirm } from '@/components/cue/ConfirmDialog';
import { RecordOptions } from '@/components/studio/RecordOptions';
import { RecordPauseButton } from '@/components/studio/RecordPauseButton';
import { useTakeControl, useTickingValue } from '@/lib/studio/takeControlStore';
import { SHORTCUTS_EVENT, useStudioKeys, withKey } from '@/components/studio/StudioShortcuts';
import { BREAKOUTS_EVENT } from '@/components/studio/breakouts/BreakoutLayer';
import { useAudioLevel } from '@/hooks/useAudioLevel';
import { useMutedSpeech } from '@/hooks/useMutedSpeech';
import { useSelfMirror } from '@/hooks/useSelfMirror';
import { useAudioOnly } from '@/lib/studio/recordingModeStore';
import { endSessionUploadWarning } from '@/lib/recording/uploadProgress';
import { endConfirm } from '@/lib/studio/endSession';
import { useLiveStatus } from '@/hooks/useLiveStatus';
import { DockDeviceList, Radio } from '@/components/studio/DockDeviceList';
import { CameraEffectsDialog } from '@/components/studio/CameraEffectsDialog';
import { AutoFrameMenuItem } from '@/components/studio/effects/AutoFrameToggle';
import { openPhoneCamera } from '@/components/studio/phoneCamera/PhoneCameraLayer';
import { canPickSpeaker } from '@/lib/media/speaker';
import { useVideoServer } from '@/components/studio/VideoServerStatus';
import { useRecording } from '@/contexts/RecordingContext';
import { recordingOrchestrator } from '@/lib/recording/RecordingOrchestrator';
import { endForEveryone } from '@/lib/studio/endFlow';
import { EndingScreen } from '@/components/studio/EndingScreen';
import { logger } from '@/lib/logger';

/**
 * The studio's control dock (docs/redesign/STUDIO_RESEARCH.md). Every control
 * has an icon AND a word and sits in the same place every session ("a zillion
 * buttons in front of me and didn't know what they did"; features renamed
 * between sessions). Mute is unmistakable: red and labelled "Muted", with a
 * live level on the mic and a nudge when you talk while muted (45% forget,
 * Zoom 2022). Raise hand is on the bar for guests, not buried in a menu.
 * Speaker choice lives in the mic menu; notes and hide-self-view in More.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

export function DockButton({ label, icon, onClick, active, danger, title, name, disabled, pressed, children, level = 0 }: {
  label: string; icon: ReactNode; onClick?: () => void; active?: boolean; danger?: boolean; title?: string; disabled?: boolean; pressed?: boolean; children?: ReactNode;
  /** Accessible name when the title says more than the caption; it must start with `label` (WCAG 2.5.3 label in name). */
  name?: string;
  /** 0..1: a lime ring grows while you talk (Meet's speaking mic). */
  level?: number;
}) {
  const tone = danger ? 'border-black bg-[#FF3B1F] text-white' : active ? 'border-black bg-[#C7F000] text-black' : 'border-black/15 bg-white text-black hover:border-black';
  return (
    <div className="relative flex flex-col items-center gap-1">
      <button type="button" onClick={onClick} title={title ?? label} aria-label={name} aria-pressed={pressed} disabled={disabled}
        style={level > 0.04 ? { boxShadow: `0 0 0 ${Math.round(2 + Math.min(1, level) * 5)}px #C7F000` } : undefined}
        className={`grid h-11 w-11 place-items-center rounded-full border-[1.5px] transition-[colors,box-shadow] duration-75 disabled:opacity-40 ${tone} ${FOCUS}`}>
        {icon}
      </button>
      <span className={`hidden whitespace-nowrap text-[11px] font-medium leading-none sm:block [@media(max-height:480px)]:hidden ${danger ? 'text-[#C42A14]' : 'text-[#4A4E55]'}`}>{label}</span>
      {children}
    </div>
  );
}

export function Popover({ open, onClose, children, align = 'center' }: { open: boolean; onClose: () => void; children: ReactNode; align?: 'center' | 'right' }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.parentElement?.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [open, onClose]);
  if (!open) return null;
  return (
    // Phones: a sheet just above the dock, full width (Meet's mobile menus), so a menu opened from a
    // button near the edge never runs off the screen.
    <div ref={ref} role="menu" className={`absolute bottom-full z-50 mb-3 max-h-[60vh] w-72 overflow-y-auto rounded-[16px] border-2 border-black bg-white py-1 text-black shadow-[0_4px_0_0_#000] ${align === 'right' ? 'right-0' : 'left-1/2 -translate-x-1/2'} ${PHONE_SHEET}`}>
      {children}
    </div>
  );
}

export const ITEM = 'flex w-full items-center gap-3 px-4 py-2.5 text-left text-[14px] hover:bg-[#F6F7F8] max-sm:min-h-12 [@media(pointer:coarse)]:min-h-11';
/** Phone placement for anything that opens from the dock: fixed, full width, just above the dock. */
const PHONE_SHEET = 'max-sm:fixed max-sm:inset-x-3 max-sm:bottom-[calc(max(env(safe-area-inset-bottom),12px)+76px)] max-sm:mb-0 max-sm:w-auto max-sm:max-h-[55dvh] max-sm:translate-x-0';

function GuestRecIndicator({ isRecording }: { isRecording: boolean }) {
  const audioOnly = useAudioOnly();
  const { paused } = useTakeControl();
  if (isRecording && paused) {
    return <span role="status" aria-live="polite" className="inline-flex items-center gap-2 rounded-full border-[1.5px] border-black bg-white px-3 py-2 text-[13px] font-semibold">Paused</span>;
  }
  return (
    <span role="status" aria-live="polite" className={`items-center gap-2 rounded-full border-[1.5px] px-3 py-2 text-[13px] font-semibold ${isRecording ? 'inline-flex border-black bg-[#FF3B1F] text-black' : 'hidden border-black/15 text-[#4A4E55] sm:inline-flex'}`}>
      <span className={`h-2 w-2 rounded-full ${isRecording ? 'animate-pulse bg-white' : 'bg-black/30'}`} aria-hidden="true" />
      {isRecording ? <><span className="sm:hidden">Rec</span><span className="hidden sm:inline">{audioOnly ? 'Your mic is being recorded' : 'You are being recorded'}</span></> : 'Not recording'}
    </span>
  );
}

function clock(ms: number) {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** The Stop button's clock: the only part of the bar that re-renders as the take runs. */
function RecordClock({ read }: { read: () => number }) {
  const { paused } = useTakeControl();
  return <>{clock(useTickingValue(read, !paused))}</>;
}

/**
 * Record turned off in advance (a webinar's host-only policy): Zoom and Meet
 * grey out Record for people without the host's permission and say why on
 * hover, rather than refusing after the press. aria-disabled keeps it
 * focusable so keyboard and screen reader users get the reason too.
 */
function LockedRecord({ reason, isRecording }: { reason: string; isRecording: boolean }) {
  return (
    <span className="group relative inline-flex">
      <button type="button" aria-disabled="true" aria-describedby="record-locked-tip" onClick={(e) => e.preventDefault()} data-record-locked
        className={`inline-flex h-11 min-w-11 cursor-not-allowed items-center justify-center gap-2 rounded-full border-[1.5px] border-[#C9CDD2] bg-[#F6F7F8] px-4 text-[14px] font-semibold text-[#6B6F76] max-sm:px-3 ${FOCUS}`}>
        <Lock size={14} aria-hidden="true" /><span className="max-sm:hidden">{isRecording ? 'Recording' : 'Record'}</span>
      </button>
      <span id="record-locked-tip" role="tooltip" className="pointer-events-none absolute bottom-full left-0 z-50 mb-2 hidden w-64 rounded-[12px] border-[1.5px] border-black bg-white p-2.5 text-[13px] font-medium leading-snug text-black shadow-[0_4px_0_0_#000] group-hover:block group-focus-within:block">{reason}</span>
    </span>
  );
}

interface StudioControlBarProps {
  isHost: boolean;
  /** Host and producer run the recording; guests only see that it is on. */
  canRecord: boolean;
  /** Why Record is off for this person before they press it (a webinar's host-only policy), shown as its tooltip. */
  recordLocked?: string | null;
  sessionId: string;
  isRecording: boolean;
  isRecordingTransitioning: boolean;
  /** The recording clock in ms; read by the Stop button's own clock as it ticks. */
  readRecordingMs: () => number;
  onStartRecording: () => void;
  onStopRecording: () => void;
  /** A countdown before the take is on screen: Record becomes Cancel. */
  counting?: boolean;
  onCancelCountdown?: () => void;
  /** The room has the take paused; Pause / Resume beside Stop when these are given. */
  paused?: boolean;
  onPause?: () => void;
  onResume?: () => void;
  /** Flag this moment of the take (host and producers, while recording). */
  onMark?: () => void;
  markCount?: number;
  isMicOn: boolean;
  isCameraOn: boolean;
  hasRaisedHand: boolean;
  onToggleMic: () => void;
  onToggleCamera: () => void;
  onToggleRaiseHand: () => void;
  showSpeakerMenu: boolean;
  setShowSpeakerMenu: (v: boolean) => void;
  audioOutputDevices: MediaDeviceInfo[];
  selectedSpeaker: string;
  onSelectSpeaker: (deviceId: string) => void;
  showReactionPicker: boolean;
  setShowReactionPicker: (v: boolean) => void;
  onSendReaction: (emoji: string) => void;
  showScriptMenu: boolean;
  setShowScriptMenu: (v: boolean) => void;
  showScriptEditor: boolean;
  setShowScriptEditor: (v: boolean) => void;
  showTeleprompter: boolean;
  setShowTeleprompter: (v: boolean) => void;
  onOpenTeleprompter: () => void;
  isScreenSharing: boolean;
  showShareMenu: boolean;
  setShowShareMenu: (v: boolean) => void;
  onStartScreenShare: () => void;
  onStopScreenShare: () => void;
  /** While sharing with room for more: share one more screen (live-multi-screenshare; Discord/Zoom multi-share). */
  onShareAnother?: () => void;
  onShowToast: (type: 'success' | 'error' | 'info' | 'warning', message: string, duration?: number) => void;
  connectionQuality: string;
  connectionState: string;
  connectionMetrics: { rtt: number; packetLoss: number; bitrate: number } | null;
  socket: Socket | null;
  leaveSession: () => void;
  /** Host: names of people whose recording is still uploading, said before ending for everyone. */
  stillUploading?: readonly string[];
  /** Your own mic, for the level on the mic button. */
  micStream?: MediaStream | null;
  /** Hide your own tile from your view (you stay on stage for everyone else). */
  selfViewHidden?: boolean;
  onToggleSelfView?: () => void;
  /** Producers: off stage with no tile, so nobody would see a screen share, a reaction or a raised hand (lib/studio/routing.ts). */
  offStage?: boolean;
  /** Producers: the push-to-talk control, in place of mic and camera (they never publish a camera). */
  talkback?: ReactNode;
}

const SIGNAL: Record<string, { bars: number; label: string }> = {
  excellent: { bars: 4, label: 'Great' }, good: { bars: 3, label: 'Good' }, fair: { bars: 2, label: 'Weak' }, poor: { bars: 1, label: 'Poor' }, offline: { bars: 0, label: 'Offline' },
};

/** Your connection as four bars with a word, in the dock's style; red only when it is really poor. */
export function Signal({ quality, state, rtt, loss }: { quality: string; state: string; rtt?: number; loss?: number }) {
  const { unreachable } = useVideoServer();
  // Down while the video server cannot be reached says so (components/studio/VideoServerStatus.tsx), never a silent "Joining".
  const reconnecting = state === 'reconnecting' || state === 'connecting' || (state === 'disconnected' && unreachable);
  const s = unreachable && state !== 'connected' ? { bars: 0, label: 'Can’t connect' } : reconnecting ? { bars: 0, label: state === 'reconnecting' ? 'Reconnecting' : 'Joining' } : SIGNAL[quality] ?? { bars: 3, label: 'Good' };
  const bad = !reconnecting && s.bars <= 1;
  // Calm by default (Meet/Zoom): nothing to see while the connection is fine.
  if (!reconnecting && s.bars >= 3) return null;
  const title = unreachable && state !== 'connected' ? 'Can’t reach the video server. Trying again.' : `Connection: ${s.label}${rtt ? ` · ${Math.round(rtt)} ms` : ''}${loss ? ` · ${loss.toFixed(1)}% lost` : ''}`;
  return (
    <div className="flex flex-col items-center gap-1" title={title} role="img" aria-label={title}>
      <span className="flex h-11 items-end gap-[3px] pb-3 max-sm:items-center max-sm:pb-0">
        {[1, 2, 3, 4].map((n) => (
          <span key={n} className={`w-[4px] rounded-full ${n <= s.bars ? (bad ? 'bg-[#FF3B1F]' : 'bg-black') : 'bg-black/15'}`} style={{ height: `${4 + n * 4}px` }} />
        ))}
      </span>
      <span className={`hidden text-[11px] font-medium leading-none sm:block ${bad ? 'text-[#C42A14]' : 'text-[#4A4E55]'}`}>{s.label}</span>
    </div>
  );
}

/** What each shared dock control reads, so the guest dock (components/studio/guest) can use them without the host's props. */
export type MicControlProps = Pick<StudioControlBarProps, 'micStream' | 'isMicOn' | 'onToggleMic' | 'showSpeakerMenu' | 'setShowSpeakerMenu' | 'isRecording' | 'audioOutputDevices' | 'selectedSpeaker' | 'onSelectSpeaker'>;
export type CameraControlProps = Pick<StudioControlBarProps, 'isCameraOn' | 'onToggleCamera' | 'isRecording'>;
export type LeaveControlProps = Pick<StudioControlBarProps, 'isHost' | 'stillUploading' | 'leaveSession' | 'socket' | 'sessionId' | 'onShowToast'>;

export function MicControl(p: MicControlProps) {
  const level = useAudioLevel(p.micStream, p.isMicOn);
  const nudge = useMutedSpeech(!p.isMicOn);
  const keys = useStudioKeys();
  return (
    <DockButton label={p.isMicOn ? 'Mute' : 'Muted'} danger={!p.isMicOn} onClick={p.onToggleMic} pressed={!p.isMicOn} title={withKey(p.isMicOn ? 'Mute your mic' : 'Unmute your mic', keys.hint('studio.mic'))}
      level={p.isMicOn ? level : 0} icon={p.isMicOn ? <Mic size={19} /> : <MicOff size={19} />}>
      <button type="button" aria-label="Microphone and speaker" onClick={() => p.setShowSpeakerMenu(!p.showSpeakerMenu)}
        className={`absolute -right-1.5 -top-0.5 grid h-6 w-6 max-sm:hidden [@media(pointer:coarse)]:hidden place-items-center rounded-full border-[1.5px] border-black bg-white text-black ${FOCUS}`}><ChevronUp size={12} /></button>
      <Popover open={p.showSpeakerMenu} onClose={() => p.setShowSpeakerMenu(false)}>
        <DockDeviceList kind="microphone" locked={p.isRecording} onPicked={() => p.setShowSpeakerMenu(false)} />
        {/* iOS Safari and Firefox cannot switch the speaker (no setSinkId): the section is left out rather than shown empty. */}
        {canPickSpeaker() && <p className="mt-1 border-t border-black/10 px-4 pb-1 pt-3 text-[12px] font-semibold uppercase tracking-wide text-[#6B6F76]">Sound plays through</p>}
        {!canPickSpeaker() ? null : p.audioOutputDevices.length === 0
          ? <p className="px-4 py-2.5 text-[13px] text-[#4A4E55]">Your browser picks the speaker.</p>
          : p.audioOutputDevices.map((d) => (
            <button key={d.deviceId} role="menuitemradio" aria-checked={p.selectedSpeaker === d.deviceId} type="button" onClick={() => { p.onSelectSpeaker(d.deviceId); p.setShowSpeakerMenu(false); }}
              className={`${ITEM} ${p.selectedSpeaker === d.deviceId ? 'font-semibold' : ''}`}>
              <Radio on={p.selectedSpeaker === d.deviceId} />
              <span className="truncate">{d.label || 'Speaker'}</span>
            </button>
          ))}
      </Popover>
      {nudge.show && (
        <div role="alert" className="absolute bottom-full left-1/2 z-40 mb-3 w-max -translate-x-1/2 rounded-full max-sm:fixed max-sm:bottom-[calc(max(env(safe-area-inset-bottom),12px)+76px)] max-sm:mb-0 max-sm:max-w-[calc(100vw-24px)] border-2 border-black bg-white px-4 py-2 text-[14px] font-medium text-black shadow-[0_3px_0_0_#000]">
          You’re talking while muted.{' '}
          <button type="button" onClick={() => { nudge.dismiss(); p.onToggleMic(); }} className="ml-1 font-semibold underline">Unmute</button>
        </div>
      )}
    </DockButton>
  );
}

/** The camera menu's open state is the dock's, so phones (no small arrow) can open it from More. */
export function CameraControl(p: CameraControlProps & { open: boolean; setOpen: (v: boolean) => void }) {
  const { open, setOpen } = p;
  const [mirror, setMirror] = useSelfMirror();
  const [effects, setEffects] = useState(false);
  const keys = useStudioKeys();
  return (
    <>
    <DockButton label={p.isCameraOn ? 'Camera' : 'Camera off'} danger={!p.isCameraOn} pressed={!p.isCameraOn} onClick={p.onToggleCamera}
      title={withKey(p.isCameraOn ? 'Turn off your camera' : 'Turn on your camera', keys.hint('studio.camera'))} icon={p.isCameraOn ? <Video size={19} /> : <VideoOff size={19} />}>
      <button type="button" aria-label="Camera settings" onClick={() => setOpen(!open)}
        className={`absolute -right-1.5 -top-0.5 grid h-6 w-6 max-sm:hidden [@media(pointer:coarse)]:hidden place-items-center rounded-full border-[1.5px] border-black bg-white text-black ${FOCUS}`}><ChevronUp size={12} /></button>
      <Popover open={open} onClose={() => setOpen(false)}>
        <DockDeviceList kind="camera" locked={p.isRecording} onPicked={() => setOpen(false)} />
        <button type="button" role="menuitemcheckbox" aria-checked={mirror} onClick={() => setMirror(!mirror)} className={`${ITEM} mt-1 border-t border-black/10`}>
          <FlipHorizontal size={16} />
          <span className="flex-1">Mirror my view <span className="block text-[12px] text-[#4A4E55]">Only for you. Others and the stream see the true picture.</span></span>
          <span className={`relative h-5 w-8 shrink-0 rounded-full border-[1.5px] border-black ${mirror ? 'bg-[#C7F000]' : 'bg-white'}`}><span className={`absolute top-[2px] h-3 w-3 rounded-full bg-black transition-[left] ${mirror ? 'left-[14px]' : 'left-[2px]'}`} /></span>
        </button>
        <AutoFrameMenuItem className={`${ITEM} border-t border-black/10`} />
        <button type="button" role="menuitem" onClick={() => { setEffects(true); setOpen(false); }} className={`${ITEM} border-t border-black/10`}>
          <Sparkles size={16} /> Backgrounds and effects
        </button>
        <button type="button" role="menuitem" onClick={() => { openPhoneCamera(); setOpen(false); }} className={`${ITEM} border-t border-black/10`} data-testid="add-phone-camera">
          <Smartphone size={16} /> <span className="flex-1">Add phone camera <span className="block text-[12px] text-[#4A4E55]">Use your phone as a second camera.</span></span>
        </button>
      </Popover>
    </DockButton>
    <CameraEffectsDialog open={effects} onClose={() => setEffects(false)} />
    </>
  );
}

function MoreControl(p: StudioControlBarProps & { onOpenCamera: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <DockButton label="More" icon={<MoreHorizontal size={19} />} onClick={() => setOpen((v) => !v)} active={p.showScriptEditor || p.showTeleprompter}>
      <Popover open={open} onClose={() => setOpen(false)}>
        {/* Phones and touch screens get no small device arrows on the mic and camera: their menus live here (Meet mobile's "More"). */}
        {!p.talkback && <>
          <button type="button" role="menuitem" className={`${ITEM} [@media(min-width:640px)_and_(pointer:fine)]:hidden`} onClick={() => { setOpen(false); p.setShowSpeakerMenu(true); }}>
            <Mic size={16} /> Microphone and speaker
          </button>
          <button type="button" role="menuitem" className={`${ITEM} [@media(min-width:640px)_and_(pointer:fine)]:hidden`} onClick={() => { setOpen(false); p.onOpenCamera(); }}>
            <Video size={16} /> Camera and effects
          </button>
        </>}
        {p.canRecord && (
          <>
            <button type="button" role="menuitem" className={ITEM} onClick={() => { if (p.showTeleprompter) p.setShowTeleprompter(false); p.setShowScriptEditor(!p.showScriptEditor); setOpen(false); }}>
              <FileText size={16} /> {p.showScriptEditor ? 'Hide notes' : 'Notes'}
            </button>
            <button type="button" role="menuitem" className={ITEM} onClick={() => { p.onOpenTeleprompter(); setOpen(false); }}>
              <Play size={16} /> {p.offStage ? 'Host\u2019s prompter' : 'Read notes as a teleprompter'}
            </button>
          </>
        )}
        {p.onToggleSelfView && (
          <button type="button" role="menuitem" className={ITEM} onClick={() => { p.onToggleSelfView?.(); setOpen(false); }}>
            {p.selfViewHidden ? <Eye size={16} /> : <EyeOff size={16} />} {p.selfViewHidden ? 'Show my video to me' : 'Hide my video from me'}
          </button>
        )}
        {p.canRecord && (
          <button type="button" role="menuitem" className={ITEM} onClick={() => { window.dispatchEvent(new Event(BREAKOUTS_EVENT)); setOpen(false); }}>
            <LayoutGrid size={16} /> Breakout rooms
          </button>
        )}
        <button type="button" role="menuitem" className={ITEM} onClick={() => { openPhoneCamera(); setOpen(false); }} data-testid="more-phone-camera">
          <Smartphone size={16} /> Phone camera
        </button>
        <button type="button" role="menuitem" className={`${ITEM} hidden sm:flex`} onClick={() => { window.dispatchEvent(new Event(SHORTCUTS_EVENT)); setOpen(false); }}>
          <Keyboard size={16} /> Keyboard shortcuts
        </button>
      </Popover>
    </DockButton>
  );
}

export function LeaveControl(p: LeaveControlProps) {
  const router = useRouter();
  // Ending while live ends the stream too (backend services/showEnd.ts), so the confirm says so.
  const live = useLiveStatus(p.sessionId ?? '', Boolean(p.isHost));
  const { confirm, dialog } = useConfirm();
  const [open, setOpen] = useState(false);
  const [ending, setEnding] = useState(false);
  const recording = useRecording();
  const leave = async () => {
    setOpen(false);
    // The host leaving starts the host-away wait (backend services/hostPresence.ts): a producer keeps the show going, otherwise it ends after a few minutes.
    const body = p.isHost
      ? 'A producer here keeps the show running. With no producer, the session ends for everyone if you are not back in a few minutes. Anything you’ve recorded keeps uploading.'
      : 'The session continues without you. Anything you’ve recorded keeps uploading.';
    const ok = await confirm({ title: 'Leave this session?', body, confirmLabel: 'Leave', tone: 'neutral' });
    if (ok) { p.leaveSession(); router.push('/dashboard'); }
  };
  const end = async () => {
    setOpen(false);
    const waiting = endSessionUploadWarning(p.stillUploading ?? []);
    const ok = await confirm(endConfirm(live, waiting));
    if (!ok) return;
    // Ending at once (lib/studio/endFlow.ts): nothing slow is waited for; the recap after the show (Riverside's post-recording screen).
    setEnding(true);
    endForEveryone({
      sessionId: p.sessionId,
      emitEnd: (id, answered) => { p.socket?.timeout(5000).emit('end-session', id, (err: Error | null, reply: unknown) => answered(err ? { ok: false } : reply)); },
      // The host left the socket room before the server's recording-stopped could reach it: stop this browser's take here.
      stopOwnRecording: () => (recording.isRecording ? recording.stopRecording() : recordingOrchestrator.stop()),
      leave: p.leaveSession,
      navigate: (path) => router.push(path),
      log: (message, data) => logger.info(message, data),
    });
    p.onShowToast('success', 'Session ended for everyone');
  };
  return (
    <div className="relative">
      {dialog}
      {ending && <EndingScreen />}
      <DockButton label={p.isHost ? 'End' : 'Leave'} danger icon={<PhoneOff size={19} />} onClick={p.isHost ? () => setOpen((v) => !v) : () => void leave()} title={p.isHost ? 'Leave or end the session' : 'Leave session'}>
        <Popover open={open} onClose={() => setOpen(false)} align="right">
          <button type="button" role="menuitem" className={ITEM} onClick={() => void leave()}><ArrowLeft size={16} /> <span><b className="block font-semibold">Leave</b><span className="text-[12px] text-[#4A4E55]">Come back within a few minutes</span></span></button>
          <button type="button" role="menuitem" className={`${ITEM} text-[#C42A14]`} onClick={() => void end()}><PhoneOff size={16} /> <span><b className="block font-semibold">End for everyone</b><span className="text-[12px]">{live.live ? 'Ends the stream and closes the room' : 'Closes the room'}</span></span></button>
        </Popover>
      </DockButton>
    </div>
  );
}

/** Phone browsers cannot share a screen (no getDisplayMedia), so the button is left out there. */
export function useCanShareScreen(): boolean {
  const [can, setCan] = useState(true);
  useEffect(() => { setCan(typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function'); }, []);
  return can;
}

export function StudioControlBar(p: StudioControlBarProps) {
  const markKey = useStudioKeys().hint('studio.mark');
  const canShare = useCanShareScreen();
  const [camMenu, setCamMenu] = useState(false);
  // Phones: icons only, 44 px targets, tighter spacing, no dividers, so the whole bar fits a 360 px screen
  // (Meet's mobile call bar). A producer's phone bar keeps record, mark, mic, camera, More and leave;
  // React and Raise hand are left off there. Landscape phones drop the labels to give the stage height.
  return (
    <div className="flex justify-center px-2 pb-[max(env(safe-area-inset-bottom),12px)] pt-2 max-sm:px-1.5 sm:px-4 sm:pb-4 [@media(max-height:480px)]:pb-[max(env(safe-area-inset-bottom),6px)] [@media(max-height:480px)]:pt-1">
      <div className="flex max-w-full items-center gap-1.5 rounded-[28px] border-2 border-black bg-white px-2.5 py-2 shadow-[0_4px_0_0_#000] max-sm:gap-1 max-sm:px-2 sm:items-end sm:gap-3.5 sm:px-5 sm:pb-2 sm:pt-2.5 [@media(max-height:480px)]:items-center [@media(max-height:480px)]:py-1.5">
        {p.canRecord ? (
          <div className="flex items-center gap-2 self-center max-sm:gap-1 sm:pb-3 [@media(max-height:480px)]:pb-0">
            {!p.isRecording && p.counting && p.onCancelCountdown ? (
              <button type="button" onClick={p.onCancelCountdown} title="Cancel the countdown (Esc)"
                className={`inline-flex h-11 min-w-11 items-center justify-center gap-2 rounded-full border-[1.5px] border-black bg-white px-4 text-[14px] font-semibold text-black hover:bg-[#F6F7F8] max-sm:px-3 ${FOCUS}`}>
                Cancel
              </button>
            ) : p.recordLocked ? <LockedRecord reason={p.recordLocked} isRecording={p.isRecording} /> : (
            <button type="button" onClick={p.isRecording ? p.onStopRecording : p.onStartRecording} disabled={p.isRecordingTransitioning}
              title={p.isRecordingTransitioning ? 'One moment' : p.isRecording ? 'Stop recording' : 'Start recording'}
              className={`inline-flex h-11 min-w-11 items-center justify-center gap-2 rounded-full border-[1.5px] border-black px-4 text-[14px] font-semibold tabular-nums transition-colors disabled:opacity-50 max-sm:px-3 ${p.isRecording ? 'bg-black text-white' : 'bg-[#FF3B1F] text-black hover:brightness-105'} ${FOCUS}`}>
              {p.isRecording ? <span className="h-3 w-3 rounded-[3px] bg-[#FF3B1F]" aria-hidden="true" /> : <span className="h-3 w-3 rounded-full bg-white" aria-hidden="true" />}
              {p.isRecordingTransitioning ? <span className="max-sm:hidden">One moment…</span> : p.isRecording ? <span><span className="max-sm:hidden">Stop · </span><RecordClock read={p.readRecordingMs} /></span> : <span className="max-sm:hidden">Record</span>}
            </button>
            )}
            {p.isRecording && p.onPause && p.onResume && (
              <RecordPauseButton paused={Boolean(p.paused)} disabled={p.isRecordingTransitioning} onPause={p.onPause} onResume={p.onResume} />
            )}
            {p.isRecording && p.onMark && (
              <button type="button" onClick={p.onMark} title={withKey('Mark this moment', markKey)} data-testid="studio-mark" aria-label={`Mark this moment. ${p.markCount ?? 0} marked so far`}
                className={`relative inline-flex h-11 items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 text-[14px] font-semibold tabular-nums text-black hover:bg-[#F6F7F8] max-sm:w-11 max-sm:justify-center max-sm:px-0 ${FOCUS}`}>
                <Flag size={16} aria-hidden="true" /><span className="hidden sm:inline">Mark</span>{(p.markCount ?? 0) > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[#C7F000] px-1 text-[12px] max-sm:absolute max-sm:-right-1 max-sm:-top-1 max-sm:border max-sm:border-black">{p.markCount}</span>}
              </button>
            )}
            <span className={p.isRecording ? 'max-sm:hidden' : 'contents'}><RecordOptions sessionId={p.sessionId} isRecording={p.isRecording} socket={p.socket} onShowToast={p.onShowToast} /></span>
          </div>
        ) : <div className="self-center sm:pb-3"><GuestRecIndicator isRecording={p.isRecording} /></div>}

        <span className="mx-1 hidden h-10 w-px self-center bg-black/10 sm:block" aria-hidden="true" />
        {p.talkback ?? <>
          <MicControl {...p} />
          <CameraControl {...p} open={camMenu} setOpen={setCamMenu} />
        </>}
        {/* Producers (offStage) have no tile, so a share, a raised hand or a reaction would reach nobody. */}
        {(canShare || p.isScreenSharing) && !p.offStage && <DockButton label={p.isScreenSharing ? 'Stop share' : 'Share'} active={p.isScreenSharing} pressed={p.isScreenSharing}
          onClick={p.isScreenSharing ? p.onStopScreenShare : p.onStartScreenShare} title={p.isScreenSharing ? 'Stop sharing your screen' : 'Share your screen'}
          icon={p.isScreenSharing ? <MonitorOff size={19} /> : <Monitor size={19} />} />}
        {p.isScreenSharing && p.onShareAnother && !p.offStage && canShare && (
          <span className="contents max-sm:hidden"><DockButton label="Another screen" onClick={p.onShareAnother} title="Share one more screen or window at the same time" icon={<MonitorUp size={19} />} /></span>
        )}
        {!p.isHost && !p.offStage && (
          <span className={p.canRecord ? 'contents max-sm:hidden' : 'contents'}><DockButton label={p.hasRaisedHand ? 'Lower hand' : 'Raise hand'} active={p.hasRaisedHand} pressed={p.hasRaisedHand} onClick={p.onToggleRaiseHand} icon={<Hand size={19} />} /></span>
        )}
        {!p.offStage && (
          <span className={p.canRecord ? 'contents max-sm:hidden' : 'contents'}><DockButton label="React" icon={<Smile size={19} />} onClick={() => p.setShowReactionPicker(!p.showReactionPicker)} active={p.showReactionPicker}>
            <EmojiReactionPicker isOpen={p.showReactionPicker} onClose={() => p.setShowReactionPicker(false)} onSelectEmoji={p.onSendReaction} />
          </DockButton></span>
        )}
        <MoreControl {...p} onOpenCamera={() => setCamMenu(true)} />
        <span className="mx-1 hidden h-10 w-px self-center bg-black/10 sm:block" aria-hidden="true" />
        <Signal quality={p.connectionQuality} state={p.connectionState} rtt={p.connectionMetrics?.rtt} loss={p.connectionMetrics?.packetLoss} />
        <LeaveControl {...p} />
      </div>
    </div>
  );
}
