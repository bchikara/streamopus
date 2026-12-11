'use client';

import { cameraLimits, qualityLabel, type CameraLimits } from '@/lib/media/capabilities';
import { useRecordingBudget } from '@/hooks/useRecordingBudget';
import { asFrameRate, type FrameRate, type VideoQuality } from '@/lib/recording/qualityBudget';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, Sparkles, Video } from 'lucide-react';
import dynamic from 'next/dynamic';
import { HearYourself, TestSound } from '@/components/studio/greenroom/SoundChecks';
import { useEffectPreview } from '@/hooks/useEffectPreview';
import type { VideoEffect } from '@/types/media';
import { blurStrengthOf } from '@/lib/video/cameraEffects';
import { useMediaSettings } from '@/contexts/MediaSettingsContext';
import { useRecording } from '@/contexts/RecordingContext';
import { useSelfMirror } from '@/hooks/useSelfMirror';
import { readStudioSound, writeStudioSound, STUDIO_SOUND_DEFAULT, type StudioSound } from '@/lib/prefs/studioSound';
import { BTN_PRIMARY, BTN_SECONDARY, FOCUS, SEGMENT, SEGMENTED } from '../ui';
import { Group, Row, Toggle } from './parts';
import { rovingKeyDown } from '@/lib/a11y/roving';
import { holdAudioContext } from '@/lib/audio/sharedAudioContext';
import { useCameraLook } from '@/hooks/useCameraLook';

/**
 * Audio and video (Zoom's Audio and Video tabs, Discord's Voice & Video):
 * the devices Cue opens by default, a test for each, and how the mic is
 * processed. Devices open only when you press Test, never on page load.
 */

const SELECT = `w-full rounded-[12px] border-[1.5px] border-black bg-white px-3 py-2.5 text-[15px] ${FOCUS}`;

function useDevices() {
  const [list, setList] = useState<MediaDeviceInfo[]>([]);
  const load = useCallback(async () => { try { setList(await navigator.mediaDevices.enumerateDevices()); } catch { setList([]); } }, []);
  useEffect(() => {
    void load();
    navigator.mediaDevices?.addEventListener('devicechange', load);
    return () => navigator.mediaDevices?.removeEventListener('devicechange', load);
  }, [load]);
  const named = list.some((d) => d.label);
  return { list, named, reload: load };
}

function DeviceSelect({ kind, value, onChange, devices, label }: { kind: MediaDeviceKind; value: string | null; onChange: (id: string) => void; devices: MediaDeviceInfo[]; label: string }) {
  const of = devices.filter((d) => d.kind === kind && d.deviceId);
  return (
    <select aria-label={label} value={value ?? of[0]?.deviceId ?? ''} onChange={(e) => onChange(e.target.value)} className={SELECT} disabled={!of.length}>
      {of.length ? of.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `${label} ${i + 1}`}</option>) : <option>No {label.toLowerCase()} found</option>}
    </select>
  );
}

/** Input level as 24 segments (Discord's and Zoom's mic meters), lime as you speak. */
function Meter({ stream }: { stream: MediaStream | null }) {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!stream) { setLevel(0); return; }
    const hold = holdAudioContext();
    if (!hold) return;
    const { ctx } = hold;
    const an = ctx.createAnalyser();
    an.fftSize = 512;
    const src = ctx.createMediaStreamSource(stream);
    src.connect(an);
    const buf = new Uint8Array(an.fftSize);
    let raf = 0; let shown = 0; let last = 0;
    const tick = (t: number) => {
      an.getByteTimeDomainData(buf);
      let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
      const target = Math.min(1, (peak / 128) * 1.8);
      shown = target > shown ? target : shown * 0.9;
      if (t - last > 50) { setLevel(shown); last = t; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); src.disconnect(); hold.release(); };
  }, [stream]);
  const lit = Math.round(level * 24);
  return (
    <div role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={24} aria-valuenow={lit} className="grid grid-cols-[repeat(24,minmax(0,1fr))] gap-1">
      {Array.from({ length: 24 }, (_, k) => (
        <span key={k} className={`h-4 rounded-[3px] ${k < lit ? (k >= 21 ? 'bg-[#FF3B1F]' : 'bg-[#C7F000] ring-1 ring-inset ring-black/20') : 'bg-[#E3E5E8]'}`} />
      ))}
    </div>
  );
}

export function AudioSection() {
  const { settings, updateSettings } = useMediaSettings();
  const { list, named, reload } = useDevices();
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [sound, setSound] = useState<StudioSound>(STUDIO_SOUND_DEFAULT);
  const [error, setError] = useState('');
  useEffect(() => { setSound(readStudioSound()); }, []);
  useEffect(() => () => stream?.getTracks().forEach((t) => t.stop()), [stream]);

  const test = async (micId = settings.selectedMicrophone, s = sound) => {
    stream?.getTracks().forEach((t) => t.stop());
    try {
      const next = await navigator.mediaDevices.getUserMedia({ audio: { ...s, ...(micId ? { deviceId: { exact: micId } } : {}) } });
      setStream(next); setError(''); void reload();
    } catch { setError('Your browser did not allow the microphone. Allow it in the address bar, then try again.'); }
  };
  const setProcessing = (next: StudioSound) => { setSound(next); writeStudioSound(next); if (stream) void test(settings.selectedMicrophone, next); };
  const original = !sound.echoCancellation && !sound.noiseSuppression && !sound.autoGainControl;

  return (
    <div className="space-y-8">
      <Group title="Devices">
        <Row stack title="Microphone" hint={named ? undefined : 'Turn on the test to see your devices by name.'}>
          <DeviceSelect kind="audioinput" label="Microphone" devices={list} value={settings.selectedMicrophone} onChange={(id) => { updateSettings({ selectedMicrophone: id }); if (stream) void test(id); }} />
          <div className="rounded-[16px] bg-[#F6F7F8] p-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <p className="text-[14px] font-medium">Input level</p>
              <button type="button" onClick={() => (stream ? (stream.getTracks().forEach((t) => t.stop()), setStream(null)) : void test())} className={BTN_SECONDARY}><Mic size={15} /> {stream ? 'Stop test' : 'Test my mic'}</button>
            </div>
            <Meter stream={stream} />
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-[13px] text-[#4A4E55]">{stream ? 'Talk normally: most of the bar should light up, never the red end.' : 'Only you see this; nobody hears it.'}</p>
              {stream && <HearYourself stream={stream} className={BTN_SECONDARY} />}
            </div>
          </div>
          {error && <p role="alert" className="text-[14px] text-[#C42A14]">{error}</p>}
        </Row>
        <Row stack title="Speaker">
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-[240px] flex-1"><DeviceSelect kind="audiooutput" label="Speaker" devices={list} value={settings.selectedSpeaker} onChange={(id) => updateSettings({ selectedSpeaker: id })} /></div>
            <TestSound sinkId={settings.selectedSpeaker} className={BTN_SECONDARY} />
          </div>
        </Row>
      </Group>
      <Group title="Studio sound">
        <Row title="Sound profile" hint="Standard cleans up a laptop mic in a normal room. Original sound keeps your mic exactly as it is, for music or a good mic in a quiet room (Zoom calls it the same).">
          <div role="radiogroup" onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]', { activate: true, orientation: 'both' })} aria-label="Sound profile" className={SEGMENTED}>
            <button type="button" role="radio" aria-checked={!original && sound.echoCancellation && sound.noiseSuppression && sound.autoGainControl} onClick={() => setProcessing(STUDIO_SOUND_DEFAULT)} className={SEGMENT}>Standard</button>
            <button type="button" role="radio" aria-checked={original} onClick={() => setProcessing({ echoCancellation: false, noiseSuppression: false, autoGainControl: false })} className={SEGMENT}>Original sound</button>
          </div>
        </Row>
        <Toggle label="Echo cancellation" hint="Stops others hearing themselves when you use speakers." on={sound.echoCancellation} onChange={(v) => setProcessing({ ...sound, echoCancellation: v })} />
        <Toggle label="Noise suppression" hint="Removes fans, keyboards and street noise." on={sound.noiseSuppression} onChange={(v) => setProcessing({ ...sound, noiseSuppression: v })} />
        <Toggle label="Automatic volume" hint="Evens out loud and quiet speech." on={sound.autoGainControl} onChange={(v) => setProcessing({ ...sound, autoGainControl: v })} />
      </Group>
      <p className="text-[14px] text-[#6B6F76]">Saved on this computer. Takes effect the next time you join a session.</p>
    </div>
  );
}

const VisualEffectsModal = dynamic(() => import('@/components/studio/VisualEffectsModal'), { ssr: false });

function effectName(e: VideoEffect | null | undefined): string {
  if (!e) return 'None';
  if (e.type === 'chroma') return 'Green screen';
  if (e.type === 'background') return e.value ? 'Background image' : 'None';
  const radius = Number(e.value);
  return radius > 0 ? (blurStrengthOf(radius) === 'strong' ? 'Strong blur' : 'Light blur') : 'None';
}

/**
 * Camera, with the preview first and its effects on it (Zoom's Video and
 * Background & effects, Meet's preview): the same blur, backgrounds and green
 * screen as the green room, saved for every session.
 */
export function VideoSection() {
  const { settings, updateSettings } = useMediaSettings();
  const [mirror, setMirror] = useSelfMirror();
  const { list, reload } = useDevices();
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [effects, setEffects] = useState(false);
  const [error, setError] = useState('');
  const { look: cameraLook } = useCameraLook();
  const shown = useEffectPreview(stream, settings.videoEffect, cameraLook);
  const limits = cameraLimits(stream?.getVideoTracks()[0]);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => { if (video.current) video.current.srcObject = shown; }, [shown]);
  useEffect(() => () => stream?.getTracks().forEach((t) => t.stop()), [stream]);
  const start = async (camId = settings.selectedCamera) => {
    stream?.getTracks().forEach((t) => t.stop());
    try {
      const next = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, ...(camId ? { deviceId: { exact: camId } } : {}) } });
      setStream(next); setError(''); void reload();
    } catch { setError('Your browser did not allow the camera. Allow it in the address bar, then try again.'); }
  };
  const stop = () => { stream?.getTracks().forEach((t) => t.stop()); setStream(null); };
  const size = stream?.getVideoTracks()[0]?.getSettings();
  const applyEffect = (e: VideoEffect) => updateSettings({ videoEffect: e });

  return (
    <div className="space-y-8">
      <div className="relative aspect-video w-full max-w-[720px] overflow-hidden rounded-[20px] border-2 border-black bg-[#111316] shadow-[0_4px_0_0_#000]">
        {stream ? (
          <>
            <video ref={video} autoPlay muted playsInline className="h-full w-full object-cover" style={mirror ? { transform: 'scaleX(-1)' } : undefined} />
            <div className="absolute inset-x-3 top-3 flex items-center justify-between gap-2">
              {size?.width ? <span className="rounded-full bg-black/70 px-2.5 py-1 text-[12px] font-medium text-white">{size.width}×{size.height}{size.frameRate ? ` · ${Math.round(size.frameRate)} fps` : ''}</span> : <span />}
              <button type="button" onClick={() => setEffects(true)} className={`${BTN_SECONDARY} !py-1.5`}><Sparkles size={15} /> Effects</button>
            </div>
            <button type="button" onClick={stop} className={`absolute bottom-3 left-1/2 -translate-x-1/2 ${BTN_SECONDARY} !py-1.5`}><Video size={15} /> Turn off camera</button>
          </>
        ) : (
          <div className="grid h-full place-items-center p-6 text-center text-white">
            <div>
              <p className="text-[16px] font-medium">See how you look before you go in</p>
              <p className="mt-1 text-[14px] text-white/70">Your camera stays off until you turn it on here.</p>
              <button type="button" onClick={() => void start()} className={`mt-4 ${BTN_PRIMARY}`}><Video size={16} /> Turn on camera</button>
            </div>
          </div>
        )}
      </div>
      {error && <p role="alert" className="text-[14px] text-[#C42A14]">{error}</p>}
      <Group>
        <Row stack title="Camera">
          <DeviceSelect kind="videoinput" label="Camera" devices={list} value={settings.selectedCamera} onChange={(id) => { updateSettings({ selectedCamera: id }); if (stream) void start(id); }} />
        </Row>
        <Row title="Background & effects" hint={`Now: ${effectName(settings.videoEffect)}. Blur, a background image or green screen, used in every session.`}>
          <button type="button" onClick={() => { setEffects(true); if (!stream) void start(); }} className={BTN_SECONDARY}><Sparkles size={15} /> Choose</button>
        </Row>
        <Toggle label="Mirror my video" hint="See yourself like a mirror. Only your own view; guests, recordings and the stream always get the true picture." on={mirror} onChange={setMirror} />
        <QualityRows limits={limits} />
      </Group>
      <p className="text-[14px] text-[#6B6F76]">Saved on this computer. The green room uses these, and you can still change them before you go in.</p>
      {effects && <VisualEffectsModal isOpen={effects} onClose={() => setEffects(false)} onApplyEffect={applyEffect} currentEffect={settings.videoEffect ?? { type: 'blur', value: '0' }} stream={shown} />}
    </div>
  );
}

/**
 * Camera quality and frame rate, with what the setting makes on disk
 * (Riverside's and Descript's "about N GB per hour" line). 60 fps opens only
 * on a camera that reports 50 fps or more; sizes and rates above the plan
 * are greyed out only when the server enforces plan limits.
 */
function QualityRows({ limits }: { limits: CameraLimits | null }) {
  const { qualitySettings, updateQualitySettings } = useRecording();
  const fps = asFrameRate(qualitySettings.frameRate);
  const { offQuality, offFps, budget } = useRecordingBudget({ quality: qualitySettings.videoQuality as VideoQuality, fps, audioQuality: qualitySettings.audioQuality, limits });
  const disabledCls = `${SEGMENT} disabled:cursor-not-allowed disabled:opacity-40`;
  return (
    <>
      <Row title="Camera quality" hint={limits ? `What your camera sends and records. This camera goes up to ${qualityLabel(limits.top)}${limits.maxFps ? ` at ${limits.maxFps} fps` : ''}.` : 'What your camera sends and records. Higher needs a faster computer and connection; 4K only if your camera supports it.'}>
        <div role="radiogroup" onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]', { activate: true, orientation: 'both' })} aria-label="Camera quality" className={SEGMENTED}>
          {(['720p', '1080p', '4k'] as const).map((q) => {
            const why = offQuality(q);
            return <button key={q} type="button" role="radio" aria-checked={qualitySettings.videoQuality === q} disabled={Boolean(why)} title={why ?? undefined} onClick={() => updateQualitySettings({ videoQuality: q })} className={disabledCls}>{qualityLabel(q)}</button>;
          })}
        </div>
      </Row>
      <Row title="Frame rate" hint={`60 fps for fast motion (games, demos); 30 for talk. The call stays at 30 either way. Your recording: ${budget.perTen}.`}>
        <div role="radiogroup" onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]', { activate: true, orientation: 'both' })} aria-label="Frame rate" className={SEGMENTED}>
          {([30, 60] as const).map((f: FrameRate) => {
            const why = offFps(f);
            return <button key={f} type="button" role="radio" aria-checked={fps === f} disabled={Boolean(why)} title={why ?? undefined} onClick={() => updateQualitySettings({ frameRate: f })} className={disabledCls}>{f} fps</button>;
          })}
        </div>
      </Row>
      {budget.warnings.map((w) => <p key={w} role="note" className="px-5 py-3 text-[14px] text-[#4A4E55]">{w}</p>)}
    </>
  );
}
