'use client';

import { Check, ChevronDown, Minus } from 'lucide-react';
import type { ReactNode } from 'react';

import { betterMic, deviceName, micKind, uplinkRating } from '@/lib/studio/greenRoomChecks';
import type { UplinkCheck } from '@/hooks/useUplinkCheck';
import { SOUND_PAUSED_MESSAGE, type AudioClockState } from '@/lib/media/audioClock';
import { HearYourself, TestSound } from './SoundChecks';

/**
 * The green room's checks, run by themselves while the person looks at their
 * preview (owner, 2026-11-12: "no hassle"). Nothing is a required step; a row
 * only asks for something when there is a problem, with a one-click fix.
 *
 * Evidence: wrong mic is the classic failure, noticed only after joining
 * (Google Meet, Daily.co); computers default to the laptop or headphone-cord
 * mic (Riverside help); echo comes from no headphones (Riverside, StreamYard);
 * a preview proves nothing about sound, so "Hear yourself" plays it back
 * (Meet's "Check your audio and video"); Riverside asks for 5 Mbps up.
 */

type Tone = 'ok' | 'warn' | 'wait' | 'off';
/** What the green room needs to know of a device (the browser's MediaDeviceInfo or the devices hook's copy). */
interface Device { deviceId: string; label: string }

const BTN = 'rounded-full border-[1.5px] border-black bg-white px-3 py-1 max-sm:min-h-11 max-sm:px-4 text-[13px] font-medium text-black transition-colors hover:bg-[#F6F7F8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

function Mark({ tone, why }: { tone: Tone; why?: string }) {
  // Each mark says what it means on hover; the row's note says why.
  if (tone === 'ok') return <span title="Ready" className="grid h-6 w-6 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-[#C7F000]" aria-label="Ready"><Check size={14} strokeWidth={3} /></span>;
  if (tone === 'warn') return <span title={why ? `Worth a look: ${why}` : 'Worth a look'} className="grid h-6 w-6 shrink-0 cursor-help place-items-center rounded-full border-[1.5px] border-black bg-[#FFB020] text-[13px] font-bold" aria-label={why ? `Worth a look: ${why}` : 'Worth a look'}>!</span>;
  if (tone === 'wait') return <span title="Checking" className="h-6 w-6 shrink-0 animate-spin rounded-full border-2 border-black/15 border-t-black" aria-label="Checking" />;
  return <span title="Off" className="grid h-6 w-6 shrink-0 place-items-center rounded-full border-[1.5px] border-black/25 text-black/40" aria-label="Off"><Minus size={14} /></span>;
}

function Picker({ label, value, devices, onChange }: { label: string; value: string | null; devices: Device[]; onChange: (id: string) => void }) {
  const current = devices.find((d) => d.deviceId === value) ?? devices[0];
  const text = deviceName(current?.label) || label;
  if (devices.length < 2) return <span className="truncate font-medium">{text}</span>;
  return (
    <span className="relative inline-flex min-w-0 max-w-full items-center gap-1 font-medium">
      <span className="truncate underline decoration-black/25 underline-offset-4">{text}</span>
      <ChevronDown size={15} className="shrink-0" aria-hidden="true" />
      <select aria-label={`Choose ${label.toLowerCase()}`} value={current?.deviceId ?? ''} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0">
        {devices.map((d) => <option key={d.deviceId} value={d.deviceId}>{deviceName(d.label) || label}</option>)}
      </select>
    </span>
  );
}

function Row({ tone, title, note, action }: { tone: Tone; title: ReactNode; note?: ReactNode; action?: ReactNode }) {
  return (
    // Phones: the buttons drop under the text so a long device name is not squeezed to nothing.
    <li className="flex items-start gap-3 px-3 py-3 max-sm:flex-wrap">
      <Mark tone={tone} why={typeof note === 'string' ? note : undefined} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2 text-[15px] text-black">{title}</div>
        {note && <p className="mt-0.5 text-[13px] leading-snug text-[#4A4E55]">{note}</p>}
      </div>
      {action && <div className="flex shrink-0 items-center gap-1.5 max-sm:basis-full max-sm:pl-9">{action}</div>}
    </li>
  );
}

export interface ReadinessProps {
  cameras: Device[];
  microphones: Device[];
  speakers: Device[];
  selectedCamera: string | null;
  selectedMicrophone: string | null;
  selectedSpeaker: string | null;
  onCamera: (id: string) => void;
  onMicrophone: (id: string) => void;
  onSpeaker: (id: string) => void;
  cameraOn: boolean;
  micOn: boolean;
  micLevel: number;
  heard: boolean;
  micStream: MediaStream | null;
  headphones: boolean | null;
  onHeadphones: (on: boolean) => void;
  uplink: UplinkCheck;
  /** Phones with a front and a back camera: one tap to the other one. */
  flip?: { label: string; onFlip: () => void } | null;
  /** Is the computer's sound running (hooks/useAudioClock)? */
  sound?: { state: AudioClockState; checking: boolean; recheck: () => void };
}

const MIC_NOTE: Record<ReturnType<typeof micKind>, (better: string) => string> = {
  capture: (b) => `This is your capture card’s sound, not a mic. Others would hear the game, not you. Use ${b}?`,
  cord: (b) => `The mic in your headphones sounds thin. ${b} will sound better.`,
  builtin: (b) => `Your laptop mic picks up the room. ${b} will sound better.`,
  dedicated: (b) => `${b} may sound better.`,
};

function MicRow(p: ReadinessProps) {
  const better = p.selectedMicrophone ? betterMic(p.selectedMicrophone, p.microphones) : null;
  const kind = micKind(p.microphones.find((m) => m.deviceId === p.selectedMicrophone)?.label);
  const meter = (
    <span className="h-1.5 w-14 shrink-0 overflow-hidden rounded-full bg-black/10" aria-hidden="true">
      <span className="block h-full rounded-full bg-black transition-[width] duration-75" style={{ width: `${Math.round(Math.min(1, p.micLevel) * 100)}%` }} />
    </span>
  );
  if (!p.micOn) return <Row tone="off" title={<span className="font-medium">Mic is off</span>} note="Others will not hear you until you turn it on." />;
  return (
    <Row
      tone={better || kind === 'capture' ? 'warn' : p.heard ? 'ok' : 'wait'}
      title={<><Picker label="Microphone" value={p.selectedMicrophone} devices={p.microphones} onChange={p.onMicrophone} />{meter}</>}
      note={better ? MIC_NOTE[kind](deviceName(better.label)) : kind === 'capture' ? 'This is your capture card’s sound, not a mic. Pick your mic so others hear you.' : p.heard ? undefined : 'Say something to check it.'}
      action={better ? <button type="button" className={BTN} onClick={() => p.onMicrophone(better.deviceId)}>Use {deviceName(better.label)}</button> : <HearYourself stream={p.micStream} className={BTN} />}
    />
  );
}

function SoundRow(p: ReadinessProps) {
  const out = p.speakers.length > 0 ? <Picker label="Speaker" value={p.selectedSpeaker} devices={p.speakers} onChange={p.onSpeaker} /> : <span className="font-medium">Sound</span>;
  if (p.headphones === true) return <Row tone="ok" title={out} note="Headphones on: no echo for anyone." action={<TestSound sinkId={p.selectedSpeaker} className={BTN} />} />;
  if (p.headphones === false) {
    return <Row tone="warn" title={out} note="No headphones. Others may hear themselves echo through your speakers." action={<button type="button" className={BTN} onClick={() => p.onHeadphones(true)}>I’m wearing them</button>} />;
  }
  return (
    <Row tone="wait" title={out} note="Wearing headphones? They stop echo."
      action={<><button type="button" className={BTN} onClick={() => p.onHeadphones(true)}>Yes</button><button type="button" className={BTN} onClick={() => p.onHeadphones(false)}>No</button></>} />
  );
}

function ConnectionRow({ uplink }: { uplink: UplinkCheck }) {
  if (uplink.state === 'checking') return <Row tone="wait" title={<span className="font-medium">Connection</span>} note="Checking your upload speed…" />;
  if (uplink.state === 'failed') return <Row tone="off" title={<span className="font-medium">Connection</span>} note="Could not check it. That is fine, you can still join." />;
  const rating = uplinkRating(uplink.mbps);
  const mbps = uplink.mbps >= 10 ? Math.round(uplink.mbps) : Math.round(uplink.mbps * 10) / 10;
  if (rating === 'slow') return <Row tone="warn" title={<span className="font-medium">Slow connection · {mbps} Mbps up</span>} note="Others may see a softer picture. Your own recording is still saved in full quality." />;
  return <Row tone="ok" title={<span className="font-medium">{rating === 'good' ? 'Good connection' : 'Connection is fine'} · {mbps} Mbps up</span>} />;
}

/** Only when the sound is really paused; a browser waiting for a click is not a problem. */
function SoundPausedRow({ sound }: { sound: NonNullable<ReadinessProps['sound']> }) {
  return (
    <Row tone="warn" title={<span className="font-medium">Sound is paused</span>} note={SOUND_PAUSED_MESSAGE}
      action={<button type="button" className={BTN} onClick={sound.recheck} disabled={sound.checking}>{sound.checking ? 'Checking…' : 'Check again'}</button>} />
  );
}

export function ReadinessList(p: ReadinessProps) {
  return (
    <ul className="tape-list divide-y divide-black/10 rounded-[18px] border-[1.5px] border-black bg-white" aria-label="Your setup">
      {p.cameraOn
        ? <Row tone="ok" title={<Picker label="Camera" value={p.selectedCamera} devices={p.cameras} onChange={p.onCamera} />} action={p.flip ? <button type="button" className={BTN} onClick={p.flip.onFlip}>{p.flip.label}</button> : undefined} />
        : <Row tone="off" title={<span className="font-medium">Camera is off</span>} note="You will join with your voice only." />}
      {p.sound?.state === 'stalled' && <SoundPausedRow sound={p.sound} />}
      <MicRow {...p} />
      <SoundRow {...p} />
      <ConnectionRow uplink={p.uplink} />
    </ul>
  );
}
