'use client';

import { useEffect, useState } from 'react';
import { Modal } from '@/components/cue/Modal';
import { useRecording } from '@/contexts/RecordingContext';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { useMediaSettings } from '@/contexts/MediaSettingsContext';
import { useAudioOnly } from '@/lib/studio/recordingModeStore';
import { logger } from '@/lib/logger';
import type { RecordingQualitySettings } from '@/types/recording';
import { cameraLimits, micLine, micReport, qualityFits, qualityLabel, type VideoQuality } from '@/lib/media/capabilities';

/**
 * Studio settings: your camera and mic, and how your recording is saved.
 * The video choice opens the camera at that size, so a 4K choice records 4K
 * when the camera can deliver it; the line under the choices shows what the
 * camera actually gives. The call itself stays light (LiveKitManager caps it). Replaces "Quick settings"
 * and the six-tab "All settings", which held a title field the top bar already
 * shows, a recording-mode switch and a transcript language that nothing read,
 * and four "coming soon" tabs. Each person's own recording uses these.
 * Sizes the open camera cannot deliver are disabled (lib/media/capabilities).
 * Browsers record audio as Opus, which tops out at 510 kbps. "Lossless"
 * also records each mic as 48 kHz WAV next to it (lib/recording/PcmRecorder),
 * the way Riverside and Zencastr offer WAV for heavy editing.
 */

type Video = RecordingQualitySettings['videoQuality'];
type Audio = RecordingQualitySettings['audioQuality'];

const VIDEO: ReadonlyArray<{ value: Video; label: string; note: string }> = [
  { value: '4k', label: '4K', note: 'Needs a 4K camera; large files' },
  { value: '1080p', label: '1080p', note: 'Best for most shows' },
  { value: '720p', label: '720p', note: 'Smaller files, slower computers' },
  { value: '480p', label: '480p', note: 'Weak computers only' },
];
const AUDIO: ReadonlyArray<{ value: Audio; label: string; note: string }> = [
  { value: 'wav', label: 'Lossless', note: 'Adds a WAV copy, ~350 MB an hour' },
  { value: 'lossless', label: 'Highest', note: '510 kbps, near lossless' },
  { value: 'maximum', label: '320 kbps', note: 'Music and sound design' },
  { value: 'high', label: '192 kbps', note: 'Best for most shows' },
  { value: 'voice', label: 'Voice', note: 'Talk only, smallest' },
];

function Choice<T extends string>({ name, options, value, onChange, disabled, off }: { name: string; options: ReadonlyArray<{ value: T; label: string; note: string }>; value: T; onChange: (v: T) => void; disabled: boolean; off?: (v: T) => string | null }) {
  return (
    <fieldset disabled={disabled} className="space-y-2">
      <legend className="mb-2 text-[14px] font-semibold text-black">{name}</legend>
      <div className="grid grid-cols-2 gap-2">
        {options.map((o) => {
          const on = o.value === value;
          const why = off?.(o.value) ?? null;
          const no = disabled || Boolean(why);
          return (
            <label key={o.value} className={`rounded-[14px] border-[1.5px] px-3 py-2.5 transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-black ${on ? 'border-black bg-[#C7F000]' : 'border-black/20 bg-white'} ${no ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:border-black'}`}>
              <input type="radio" name={name} value={o.value} checked={on} disabled={Boolean(why)} onChange={() => onChange(o.value)} className="sr-only" />
              <span className="block text-[14px] font-semibold text-black">{o.label}</span>
              <span className="block text-[12px] text-[#4A4E55]">{why ?? o.note}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** The codec LocalRecorder will pick here: WebM with Opus where supported, else MP4 with AAC (Safari). */
function audioCodec(): string {
  if (typeof MediaRecorder === 'undefined') return 'compressed audio';
  return ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'audio/webm;codecs=opus'].some((t) => MediaRecorder.isTypeSupported(t)) ? 'Opus' : 'AAC';
}

function useDevices(open: boolean) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    if (!open) return;
    const load = () => navigator.mediaDevices.enumerateDevices().then(setDevices).catch(() => setDevices([]));
    void load();
    navigator.mediaDevices.addEventListener('devicechange', load);
    return () => navigator.mediaDevices.removeEventListener('devicechange', load);
  }, [open]);
  return devices;
}

const SELECT = 'mt-1 w-full rounded-[12px] border-[1.5px] border-black/25 bg-white px-3 py-2 text-[14px] text-black outline-none focus:border-black disabled:opacity-50';

function DeviceSelect({ label, kind, devices, value, disabled, onPick }: { label: string; kind: MediaDeviceKind; devices: MediaDeviceInfo[]; value: string | null; disabled: boolean; onPick: (id: string) => void }) {
  const list = devices.filter((d) => d.kind === kind && d.deviceId);
  if (list.length === 0) return null;
  return (
    <label className="block text-[14px] font-semibold text-black">{label}
      <select className={SELECT} value={value ?? list[0].deviceId} disabled={disabled} onChange={(e) => onPick(e.target.value)}>
        {list.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `${label} ${i + 1}`}</option>)}
      </select>
    </label>
  );
}

/** `offStage`: a producer, who is never recorded, gets only the camera and mic (Riverside hides recording quality from producers). */
export function StudioSettings({ isOpen, onClose, offStage = false }: { isOpen: boolean; onClose: () => void; offStage?: boolean }) {
  const { isRecording } = useRecording();
  const { localStream, localMicStream, switchDevice } = useResilientStudio();
  const { settings } = useMediaSettings();
  const devices = useDevices(isOpen);
  const audioOnly = useAudioOnly();
  const [busy, setBusy] = useState(false);
  const track = localStream?.getVideoTracks()[0];
  const actual = track?.getSettings();
  const limits = cameraLimits(track);
  const mic = micLine(micReport(localMicStream?.getAudioTracks()[0]));
  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    try { await job(); } catch (e) { logger.error('Settings change failed', e); } finally { setBusy(false); }
  };
  const lock = isRecording || busy;
  return (
    <Modal open={isOpen} onClose={onClose} title="Settings" description={offStage ? 'Your camera and mic. You are producing, so nothing of yours is recorded.' : 'Your camera and mic, and how your own recording is saved. Each person records on their own computer.'} maxWidth="max-w-lg">
      <div className="max-h-[66vh] space-y-5 overflow-y-auto pr-1">
        {isRecording && <p role="status" className="rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[13px] text-black">Locked while recording, so a take never changes source halfway. Change it before the next take.</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <DeviceSelect label="Camera" kind="videoinput" devices={devices} value={settings.selectedCamera} disabled={lock} onPick={(id) => void run(() => switchDevice('camera', id))} />
          <DeviceSelect label="Microphone" kind="audioinput" devices={devices} value={settings.selectedMicrophone} disabled={lock} onPick={(id) => void run(() => switchDevice('microphone', id))} />
        </div>
        {!offStage && <RecordingChoices lock={lock} busy={busy} limits={limits} actual={actual} mic={mic} audioOnly={audioOnly} run={run} />}
      </div>
    </Modal>
  );
}

function RecordingChoices({ lock, busy, limits, actual, mic, audioOnly, run }: {
  lock: boolean; busy: boolean; limits: ReturnType<typeof cameraLimits>; actual: MediaTrackSettings | undefined; mic: string | null; audioOnly: boolean; run: (job: () => Promise<void>) => Promise<void>;
}) {
  const { qualitySettings, updateQualitySettings } = useRecording();
  const { setCaptureQuality } = useResilientStudio();
  return (
    <>
      {audioOnly && <p role="note" className="rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[13px] text-black">This session records audio only. The video choice sets what others see, not what is saved.</p>}
      <Choice name="Video" options={VIDEO} value={qualitySettings.videoQuality} disabled={lock}
        off={(v) => (qualityFits(v as VideoQuality, limits) ? null : `This camera tops out at ${qualityLabel(limits!.top)}`)}
        onChange={(v) => { updateQualitySettings({ videoQuality: v }); void run(() => setCaptureQuality(v)); }} />
      {actual?.width && actual.height ? (
        <p className="-mt-3 text-[13px] text-[#4A4E55]">
          {busy ? 'Reopening your camera…' : `Your camera is giving ${actual.width}×${actual.height}${actual.frameRate ? ` at ${Math.round(actual.frameRate)} fps` : ''}.${audioOnly ? '' : ' Recordings are saved at this size.'}`}
        </p>
      ) : null}
      <Choice name="Audio" options={AUDIO} value={qualitySettings.audioQuality} onChange={(v) => updateQualitySettings({ audioQuality: v })} disabled={lock} />
      {mic && <p className="-mt-3 text-[13px] text-[#4A4E55]">{mic} This browser records it as {audioCodec()}{qualitySettings.audioQuality === 'wav' ? ', plus an uncompressed 48 kHz WAV of every mic for editing' : ''}.</p>}
    </>
  );
}
