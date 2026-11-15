'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, Play, Video } from 'lucide-react';
import { useMediaSettings } from '@/contexts/MediaSettingsContext';
import { useRecording } from '@/contexts/RecordingContext';
import { useSelfMirror } from '@/hooks/useSelfMirror';
import { readStudioSound, writeStudioSound, STUDIO_SOUND_DEFAULT, type StudioSound } from '@/lib/prefs/studioSound';
import { BTN_SECONDARY, FOCUS } from '../ui';
import { Group, Row, Toggle } from './parts';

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

function Meter({ stream }: { stream: MediaStream | null }) {
  const bar = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!stream) return;
    const ctx = new AudioContext();
    const an = ctx.createAnalyser();
    an.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Uint8Array(an.fftSize);
    let raf = 0;
    const tick = () => {
      an.getByteTimeDomainData(buf);
      let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
      if (bar.current) bar.current.style.width = `${Math.min(100, (peak / 128) * 160)}%`;
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => { cancelAnimationFrame(raf); void ctx.close(); };
  }, [stream]);
  return <span className="block h-2.5 w-full overflow-hidden rounded-full bg-[#E3E5E8]" aria-label="Microphone level"><span ref={bar} className="block h-full w-0 rounded-full bg-[#C7F000] transition-[width] duration-75" /></span>;
}

/** A short two-note chime through the chosen speaker. */
async function playTest(speakerId: string | null) {
  const ctx = new AudioContext();
  const dest = ctx.createMediaStreamDestination();
  [660, 880].forEach((f, i) => {
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.value = f; g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.25);
    g.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + i * 0.25 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.25 + 0.3);
    o.connect(g).connect(dest); o.start(ctx.currentTime + i * 0.25); o.stop(ctx.currentTime + i * 0.25 + 0.32);
  });
  const el = new Audio();
  el.srcObject = dest.stream;
  const sink = el as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
  if (speakerId && sink.setSinkId) await sink.setSinkId(speakerId).catch(() => undefined);
  await el.play().catch(() => undefined);
  window.setTimeout(() => { el.pause(); void ctx.close(); }, 900);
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
        <Row stack title="Microphone" hint={named ? undefined : 'Press Test to see your devices by name.'}>
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-[240px] flex-1"><DeviceSelect kind="audioinput" label="Microphone" devices={list} value={settings.selectedMicrophone} onChange={(id) => { updateSettings({ selectedMicrophone: id }); if (stream) void test(id); }} /></div>
            <button type="button" onClick={() => (stream ? (stream.getTracks().forEach((t) => t.stop()), setStream(null)) : void test())} className={BTN_SECONDARY}><Mic size={15} /> {stream ? 'Stop test' : 'Test'}</button>
          </div>
          {stream && <div><Meter stream={stream} /><p className="mt-1.5 text-[13px] text-[#4A4E55]">Talk: the bar should move. Only you see this; nobody hears it.</p></div>}
          {error && <p role="alert" className="text-[14px] text-[#C42A14]">{error}</p>}
        </Row>
        <Row stack title="Speaker">
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-[240px] flex-1"><DeviceSelect kind="audiooutput" label="Speaker" devices={list} value={settings.selectedSpeaker} onChange={(id) => updateSettings({ selectedSpeaker: id })} /></div>
            <button type="button" onClick={() => void playTest(settings.selectedSpeaker)} className={BTN_SECONDARY}><Play size={15} /> Play a sound</button>
          </div>
        </Row>
      </Group>
      <Group title="Studio sound">
        <Row title="Sound profile" hint="Standard cleans up a laptop mic in a normal room. Original sound keeps your mic exactly as it is, for music or a good mic in a quiet room (Zoom calls it the same).">
          <div role="radiogroup" aria-label="Sound profile" className="flex gap-1 rounded-full bg-[#F6F7F8] p-1">
            <button type="button" role="radio" aria-checked={!original && sound.echoCancellation && sound.noiseSuppression && sound.autoGainControl} onClick={() => setProcessing(STUDIO_SOUND_DEFAULT)} className={`rounded-full px-4 py-1.5 text-[14px] font-medium aria-checked:bg-black aria-checked:text-white ${FOCUS}`}>Standard</button>
            <button type="button" role="radio" aria-checked={original} onClick={() => setProcessing({ echoCancellation: false, noiseSuppression: false, autoGainControl: false })} className={`rounded-full px-4 py-1.5 text-[14px] font-medium aria-checked:bg-black aria-checked:text-white ${FOCUS}`}>Original sound</button>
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

export function VideoSection() {
  const { settings, updateSettings } = useMediaSettings();
  const { qualitySettings, updateQualitySettings } = useRecording();
  const [mirror, setMirror] = useSelfMirror();
  const { list, reload } = useDevices();
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => { if (video.current) video.current.srcObject = stream; }, [stream]);
  useEffect(() => () => stream?.getTracks().forEach((t) => t.stop()), [stream]);
  const test = async (camId = settings.selectedCamera) => {
    stream?.getTracks().forEach((t) => t.stop());
    try {
      const next = await navigator.mediaDevices.getUserMedia({ video: camId ? { deviceId: { exact: camId } } : true });
      setStream(next); setError(''); void reload();
    } catch { setError('Your browser did not allow the camera. Allow it in the address bar, then try again.'); }
  };
  const size = stream?.getVideoTracks()[0]?.getSettings();

  return (
    <div className="space-y-8">
      <Group title="Camera">
        <Row stack title="Camera">
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-[240px] flex-1"><DeviceSelect kind="videoinput" label="Camera" devices={list} value={settings.selectedCamera} onChange={(id) => { updateSettings({ selectedCamera: id }); if (stream) void test(id); }} /></div>
            <button type="button" onClick={() => (stream ? (stream.getTracks().forEach((t) => t.stop()), setStream(null)) : void test())} className={BTN_SECONDARY}><Video size={15} /> {stream ? 'Stop preview' : 'Preview'}</button>
          </div>
          {stream && (
            <div className="max-w-[440px] overflow-hidden rounded-[16px] bg-black">
              <video ref={video} autoPlay muted playsInline className="aspect-video w-full object-cover" style={mirror ? { transform: 'scaleX(-1)' } : undefined} />
              {size?.width && <p className="px-3 py-1.5 text-[12px] text-white/80">{size.width}×{size.height}{size.frameRate ? ` · ${Math.round(size.frameRate)} fps` : ''}</p>}
            </div>
          )}
          {error && <p role="alert" className="text-[14px] text-[#C42A14]">{error}</p>}
        </Row>
        <Toggle label="Mirror my video" hint="See yourself like a mirror. Only your own view; guests, recordings and the stream always get the true picture." on={mirror} onChange={setMirror} />
        <Row title="Camera quality" hint="What your camera sends and records. Higher needs a faster computer and connection; 4K only if your camera supports it.">
          <div role="radiogroup" aria-label="Camera quality" className="flex gap-1 rounded-full bg-[#F6F7F8] p-1">
            {(['720p', '1080p', '4k'] as const).map((q) => (
              <button key={q} type="button" role="radio" aria-checked={qualitySettings.videoQuality === q} onClick={() => updateQualitySettings({ videoQuality: q })}
                className={`rounded-full px-4 py-1.5 text-[14px] font-medium aria-checked:bg-black aria-checked:text-white ${FOCUS}`}>{q === '4k' ? '4K' : q}</button>
            ))}
          </div>
        </Row>
      </Group>
      <p className="text-[14px] text-[#6B6F76]">Saved on this computer. The green room uses these, and you can still change them before you go in.</p>
    </div>
  );
}
