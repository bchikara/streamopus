'use client';

import { API_BASE_URL } from '@/lib/api-config';
import React, { use, useState, useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowLeft, MessageCircle, HelpCircle, Headphones, ChevronDown, Settings } from 'lucide-react';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useMediaSettings } from '@/contexts/MediaSettingsContext';
import { useMediaDevices } from '@/hooks/useMediaDevices';
import VideoPreview from '@/components/studio/VideoPreview';
import DeviceSelector from '@/components/studio/DeviceSelector';
import PermissionModal from '@/components/studio/PermissionModal';
import { StudioLoading } from '@/components/studio/StudioLoading';
import { LivingBackground } from '@/components/redesign/LivingBackground';
import { LocalVideoTrack } from 'livekit-client';
import { BackgroundProcessor, supportsModernBackgroundProcessors } from '@livekit/track-processors';
import { ChromaKeyProcessor } from '@/lib/video/ChromaKeyProcessor';
import { useDeviceCheckReport } from '@/hooks/useDeviceCheckReport';

interface LobbyPageProps {
  params: Promise<{ sessionId: string }>;
}

const HEADPHONES_STORAGE_KEY = 'opus_using_headphones';

interface LobbySession {
  userId: string;
  name?: string;
  invitees?: { email: string; role: string }[];
}

/* Live mic level (0..1) from a stream — proves the mic works, the #1 job of a
   pre-join screen. Local Web Audio analyser; cleans up on stream change. */
function useMicLevel(stream: MediaStream | null, enabled: boolean): number {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!stream || !enabled) { setLevel(0); return; }
    const track = stream.getAudioTracks()[0];
    if (!track) { setLevel(0); return; }
    let raf = 0;
    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(new MediaStream([track]));
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.6;
      src.connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      let smoothed = 0;
      const tick = () => {
        // RMS of the time-domain waveform = perceived loudness, then scale up
        // (speech rarely maxes the range) and smooth so the bars feel natural.
        analyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i++) { const v = (data[i] - 128) / 128; sumSq += v * v; }
        const rms = Math.sqrt(sumSq / data.length);
        const lvl = Math.min(1, rms * 3.2); // boost: speaking ~0.05-0.3 rms → visible
        smoothed = smoothed * 0.5 + lvl * 0.5;
        setLevel(smoothed);
        raf = requestAnimationFrame(tick);
      };
      tick();
    } catch { /* AudioContext unavailable — meter just stays flat */ }
    return () => { cancelAnimationFrame(raf); ctx?.close().catch(() => {}); };
  }, [stream, enabled]);
  return level;
}

/* Google-Meet-style mic indicator: 3 vertical bars (centre tallest) whose
   heights track the live level. A min-height keeps them visible at rest. */
function MicBars({ level, muted }: { level: number; muted?: boolean }) {
  const weights = [0.55, 1, 0.55]; // outer bars shorter, centre peaks
  return (
    <span className="flex h-4 items-center gap-[3px]">
      {weights.map((w, i) => {
        const h = muted ? 22 : 22 + Math.min(100, level * 100) * w * 0.78;
        return (
          <span
            key={i}
            className={`w-[3px] rounded-full transition-[height] duration-75 ease-out ${muted ? 'bg-white/30' : 'bg-cue-lime'}`}
            style={{ height: `${h}%` }}
          />
        );
      })}
    </span>
  );
}

export default function LobbyPage({ params }: LobbyPageProps) {
  const { sessionId } = use(params);
  const router = useRouter();
  const searchParams = useSearchParams();
  const guestNameParam = searchParams.get('name') || '';
  const { user } = useUserProfile();
  const { settings: mediaSettings, updateSettings: updateMediaSettings } = useMediaSettings();
  const [showPermissionModal, setShowPermissionModal] = useState(false);
  const [usingHeadphones, setUsingHeadphones] = useState(false);
  const [isJoining, setIsJoining] = useState(false);
  const [userName, setUserName] = useState(guestNameParam);
  const [nameError, setNameError] = useState(false);
  const [userRole, setUserRole] = useState<'host' | 'producer' | 'guest'>('guest');
  const [showHelpDropdown, setShowHelpDropdown] = useState(false);
  const [showDevices, setShowDevices] = useState(false);
  const [sessionData, setSessionData] = useState<{ session: LobbySession } | null>(null);
  const [sessionLoading, setSessionLoading] = useState(!!sessionId);
  // 'signin': nobody is signed in. 'denied': signed in but not on this
  // session (they need the join link). The server owns the answer.
  const [access, setAccess] = useState<'ok' | 'signin' | 'denied'>('ok');
  const [serverRole, setServerRole] = useState<'host' | 'producer' | 'guest' | null>(null);
  const devRef = useRef<HTMLDivElement>(null);

  // Fetch session (REST)
  useEffect(() => {
    if (!sessionId) return;
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    fetch(`${API_BASE_URL}/api/sessions/${sessionId}`, {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then((r) => {
        if (r.status === 401) setAccess('signin');
        else if (r.status === 403 || r.status === 404) setAccess('denied');
        return r.ok ? r.json() : null;
      })
      .then((data) => {
        if (!data?.session) return;
        setSessionData({ session: data.session });
        if (data.role) setServerRole(data.role);
      })
      .catch(() => {})
      .finally(() => setSessionLoading(false));
  }, [sessionId]);

  const {
    cameras, microphones, speakers,
    selectedCamera, selectedMicrophone, selectedSpeaker,
    cameraEnabled, microphoneEnabled, stream, permissions, isLoading,
    requestMediaStream, selectCamera, selectMicrophone, selectSpeaker,
    toggleCamera, toggleMicrophone,
  } = useMediaDevices();

  const micLevel = useMicLevel(stream, microphoneEnabled);
  useDeviceCheckReport({ sessionId, role: serverRole, stream, cameraEnabled, microphoneEnabled, micLevel });

  // Live-effect preview for the MAIN camera box. ONE processor + ONE track are
  // reused across effect changes (switchTo avoids reinit/bleed); a serialized
  // queue guarantees rapid clicks apply in order with no overlapping builds.
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const previewTrackRef = useRef<LocalVideoTrack | null>(null);
  const processorRef = useRef<ReturnType<typeof BackgroundProcessor> | null>(null);
  const chromaRef = useRef<ChromaKeyProcessor | null>(null);
  const effectQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    const src = stream?.getVideoTracks()[0];
    const eff = mediaSettings.videoEffect;
    const blur = eff?.type === 'blur' ? Number(eff.value) : 0;
    const bg = eff?.type === 'background' ? eff.value : null;
    const isChroma = eff?.type === 'chroma';
    const aiEffect = blur > 0 || !!bg;
    const aiOpts = bg
      ? { mode: 'virtual-background' as const, imagePath: bg }
      : { mode: 'background-blur' as const, blurRadius: blur };

    const teardownAi = () => { try { previewTrackRef.current?.stop(); } catch {} previewTrackRef.current = null; processorRef.current = null; };
    const teardownChroma = () => { try { chromaRef.current?.destroy(); } catch {} chromaRef.current = null; };

    // Serialize so rapid changes apply in order (no overlap/bleed).
    effectQueueRef.current = effectQueueRef.current.then(async () => {
      if (!stream || !src) { teardownAi(); teardownChroma(); setPreviewStream(stream); return; }

      // GREEN SCREEN (chroma key) — our WebGL processor.
      if (isChroma) {
        teardownAi();
        try {
          const cfg = { ...eff!.chroma, backgroundUrl: eff!.chroma?.backgroundUrl ?? null };
          if (chromaRef.current?.processedTrack) {
            await chromaRef.current.update(cfg);
          } else {
            const proc = new ChromaKeyProcessor(cfg);
            await proc.init({ kind: 'video' as never, track: src.clone() });
            chromaRef.current = proc;
            setPreviewStream(proc.processedTrack ? new MediaStream([proc.processedTrack]) : stream);
          }
        } catch { setPreviewStream(stream); }
        return;
      }

      teardownChroma();

      // AI blur / background — LiveKit processor (GPU, single pipeline).
      if (!aiEffect || !supportsModernBackgroundProcessors()) { teardownAi(); setPreviewStream(stream); return; }
      try {
        if (previewTrackRef.current && processorRef.current) {
          await processorRef.current.switchTo(aiOpts);
        } else {
          const lvt = new LocalVideoTrack(src.clone());
          const proc = BackgroundProcessor({ ...aiOpts, segmenterOptions: { delegate: 'GPU' } }, undefined);
          await lvt.setProcessor(proc);
          previewTrackRef.current = lvt;
          processorRef.current = proc;
          setPreviewStream(new MediaStream([lvt.mediaStreamTrack]));
        }
      } catch { setPreviewStream(stream); }
    });
  }, [stream, mediaSettings.videoEffect]);

  useEffect(() => () => { try { previewTrackRef.current?.stop(); } catch {} try { chromaRef.current?.destroy(); } catch {} }, []);

  // Role comes from the server (owner = host, crew = their role); the name
  // defaults to the account name, which for a link guest is what they typed.
  useEffect(() => {
    if (serverRole) setUserRole(serverRole);
    if (user) setUserName((n) => n || user.name || guestNameParam);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverRole, user]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem(HEADPHONES_STORAGE_KEY);
      if (saved !== null) setUsingHeadphones(saved === 'true');
    }
  }, []);

  useEffect(() => { requestMediaStream(true, true); }, [requestMediaStream]);

  // close device popover on outside click
  useEffect(() => {
    const onDown = (e: MouseEvent) => { if (devRef.current && !devRef.current.contains(e.target as Node)) setShowDevices(false); };
    if (showDevices) document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [showDevices]);

  const handleHeadphonesToggle = () => {
    const v = !usingHeadphones;
    setUsingHeadphones(v);
    if (typeof window !== 'undefined') localStorage.setItem(HEADPHONES_STORAGE_KEY, String(v));
  };

  const getQualityLabel = () => {
    if (!stream) return 'Auto';
    const vt = stream.getVideoTracks()[0];
    if (!vt) return 'Auto';
    const s = vt.getSettings();
    const w = s.width || 0, h = s.height || 0, fr = Math.round(s.frameRate || 30);
    if (w >= 3840 || h >= 2160) return `4K · ${fr}fps`;
    if (w >= 1920 || h >= 1080) return `1080p · ${fr}fps`;
    if (w >= 1280 || h >= 720) return `720p · ${fr}fps`;
    return `${w}×${h} · ${fr}fps`;
  };

  const ctaLabel = userRole === 'host' ? 'Enter studio' : userRole === 'producer' ? 'Join as producer' : 'Join now';

  const handleJoin = async () => {
    if (!userName.trim()) { setNameError(true); return; }
    setIsJoining(true);
    updateMediaSettings({ selectedCamera, selectedMicrophone, selectedSpeaker, cameraEnabled, microphoneEnabled, usingHeadphones });
    sessionStorage.setItem('studio_setup_config', JSON.stringify({ userName, userRole }));
    setTimeout(() => router.push(`/studio/${sessionId}?fromSetup=true`), 400);
  };

  const handleAllowAccess = async () => {
    await requestMediaStream(true, true);
    if (permissions.camera === 'denied' || permissions.microphone === 'denied') setShowPermissionModal(true);
  };

  const studioName = sessionData?.session?.name?.trim() || 'Your studio';

  if (isLoading || sessionLoading) {
    return (
      <StudioLoading
        variant="lobby"
        label="Preparing the green room"
        detail="Checking your camera and mic before you go in"
      />
    );
  }

  if (access !== 'ok') {
    const signin = access === 'signin';
    return (
      <div className="flex min-h-screen items-center justify-center bg-cue-bg px-4 text-center">
        <div className="max-w-sm">
          <h1 className="mb-2 font-display text-2xl font-medium tracking-tight text-cue-text">
            {signin ? 'Sign in to enter' : 'You are not on this session yet'}
          </h1>
          <p className="mb-6 text-sm text-cue-muted">
            {signin ? 'Sign in, or open the join link the host sent you.' : 'Open the join link the host sent you to get a seat.'}
          </p>
          {signin && (
            <button onClick={() => router.push(`/signin?redirect=${encodeURIComponent(`/studio/${sessionId}/lobby`)}`)} className="rounded-full bg-cue-lime px-6 py-3 text-sm font-medium text-cue-bg transition-all hover:brightness-105">
              Sign in
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="relative min-h-screen overflow-hidden bg-cue-bg font-body text-cue-text">
      {/* Living mesh background — subtle drift to keep the room feeling alive. */}
      <LivingBackground className="opacity-50" />
      {/* Header */}
      <div className="relative z-10 flex h-14 items-center justify-between border-b border-white/[0.06] px-6">
        <div className="flex items-center gap-4">
          <button onClick={() => router.back()} className="text-cue-muted transition-colors hover:text-cue-text">
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-cue-lime font-display text-base font-semibold text-cue-bg">C</span>
            <span className="font-display text-lg font-medium tracking-tight">Cue</span>
            <span className="text-cue-faint">·</span>
            <span className="text-sm text-cue-muted">{studioName}</span>
          </div>
        </div>
        <div className="relative">
          <button onClick={() => setShowHelpDropdown((s) => !s)} className="flex items-center gap-2 rounded-full border border-white/12 px-4 py-2 text-sm font-medium text-cue-text transition-colors hover:bg-white/5">
            <MessageCircle className="h-4 w-4" /> Get help
          </button>
          <AnimatePresence>
            {showHelpDropdown && (
              <>
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-40" onClick={() => setShowHelpDropdown(false)} />
                <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}
                  className="absolute right-0 top-full z-50 mt-2 w-56 overflow-hidden rounded-cue-lg border border-white/10 bg-cue-overlay shadow-cue-panel">
                  <button className="flex w-full items-center gap-3 px-4 py-3 text-left text-cue-text transition-colors hover:bg-white/[0.06]"><MessageCircle className="h-5 w-5 text-cue-muted" /> Chat support</button>
                  <button className="flex w-full items-center gap-3 border-t border-white/[0.06] px-4 py-3 text-left text-cue-text transition-colors hover:bg-white/[0.06]"><HelpCircle className="h-5 w-5 text-cue-muted" /> How to connect</button>
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Main — 2-column (video left, controls right), the Meet/Zoom/Riverside
          pattern: a big preview beside a focused join panel, vertically centred. */}
      <div className="relative z-10 flex min-h-[calc(100vh-3.5rem)] items-center justify-center px-6 py-8">
        <div className="grid w-full max-w-5xl items-center gap-8 lg:grid-cols-[1fr_1.5fr]">
          {/* RIGHT (lg) — video preview (the mirror) with live mic meter.
              order-first on mobile so the preview leads on small screens. */}
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }} className="relative order-first lg:order-last">
            <VideoPreview
              stream={previewStream || stream}
              cameraEnabled={cameraEnabled}
              microphoneEnabled={microphoneEnabled}
              onToggleCamera={toggleCamera}
              onToggleMicrophone={toggleMicrophone}
              quality={getQualityLabel()}
            />
            {stream && (
              <div className="pointer-events-none absolute bottom-4 left-4 z-10 flex items-center rounded-full border border-white/12 bg-black/45 px-3.5 py-2.5 backdrop-blur-md">
                <MicBars level={microphoneEnabled ? micLevel : 0} muted={!microphoneEnabled} />
              </div>
            )}
          </motion.div>

          {/* LEFT (lg) — join panel */}
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, delay: 0.08 }} className="w-full">
            <p className="font-cockpit text-[11px] font-semibold uppercase tracking-[0.12em] text-cue-lime">Green room</p>
            <h1 className="mt-1.5 font-display text-3xl font-medium tracking-tight">Ready when you are</h1>
            <p className="mt-1.5 text-sm text-cue-muted">
              Check your camera &amp; mic, then go live. Joining as <span className="text-cue-text capitalize">{userRole}</span>.
            </p>

            {/* Name + role */}
            <div className={`mt-6 flex h-12 items-center gap-3 rounded-cue-lg border bg-cue-surface px-4 transition-colors ${nameError ? 'border-cue-danger/60' : 'border-white/[0.1] focus-within:border-cue-lime/55'}`}>
              <input
                type="text"
                value={userName}
                onChange={(e) => { setUserName(e.target.value); setNameError(false); }}
                onKeyDown={(e) => { if (e.key === 'Enter') { if (stream) handleJoin(); else handleAllowAccess(); } }}
                placeholder="Enter your name"
                className="flex-1 bg-transparent text-base text-cue-text outline-none placeholder-cue-faint"
              />
              <span className="rounded-full bg-cue-lime/12 px-3 py-1 text-xs font-semibold capitalize text-cue-lime">{userRole}</span>
            </div>
            {nameError && <p className="mt-1.5 text-xs text-cue-danger">Please enter your name to continue.</p>}

            {/* Devices — visible (collapsible), like Meet/Zoom's gear-open state */}
            <div ref={devRef} className="mt-3">
              <button
                onClick={() => setShowDevices((s) => !s)}
                className="flex h-11 w-full items-center justify-between gap-2 rounded-cue-lg border border-white/[0.08] bg-cue-surface px-4 text-sm text-cue-muted transition-colors hover:border-white/[0.16] hover:text-cue-text"
              >
                <span className="flex items-center gap-2"><Settings size={16} /> Camera, mic &amp; speaker</span>
                <ChevronDown size={16} className={`transition-transform ${showDevices ? 'rotate-180' : ''}`} />
              </button>
              <AnimatePresence>
                {showDevices && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.15 }}
                  >
                    {/* no overflow-hidden here — the device dropdowns open as
                        absolute popovers and must escape this container. */}
                    <div className="mt-2 space-y-2 rounded-cue-lg border border-white/10 bg-cue-surface/60 p-3">
                      <DeviceSelector type="camera" devices={cameras} selectedDevice={selectedCamera} onSelect={(id) => { selectCamera(id); requestMediaStream(true, microphoneEnabled); }} disabled={!cameraEnabled} />
                      <DeviceSelector type="microphone" devices={microphones} selectedDevice={selectedMicrophone} onSelect={(id) => { selectMicrophone(id); requestMediaStream(cameraEnabled, true); }} disabled={!microphoneEnabled} />
                      <DeviceSelector type="speaker" devices={speakers} selectedDevice={selectedSpeaker} onSelect={selectSpeaker} />
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Primary action */}
            {stream ? (
              <button
                onClick={handleJoin}
                disabled={isJoining}
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-cue-lime py-3.5 text-base font-semibold text-cue-bg shadow-[0_12px_32px_-12px_rgba(199,240,0,0.5)] transition-all hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isJoining ? 'Joining…' : <>{ctaLabel} →</>}
              </button>
            ) : (
              <button
                onClick={handleAllowAccess}
                className="mt-4 w-full rounded-full bg-cue-lime py-3.5 text-base font-semibold text-cue-bg shadow-[0_12px_32px_-12px_rgba(199,240,0,0.5)] transition-all hover:brightness-105"
              >
                Allow camera &amp; mic
              </button>
            )}

            {/* Headphones — a clear, full-width toggle row */}
            <button
              onClick={handleHeadphonesToggle}
              role="switch"
              aria-checked={usingHeadphones}
              className="mt-4 flex w-full items-center gap-3 rounded-cue-lg border border-white/[0.08] bg-cue-surface px-4 py-3 text-left transition-colors hover:border-white/[0.16]"
            >
              <Headphones size={18} className="flex-shrink-0 text-cue-muted" strokeWidth={1.75} />
              <span className="flex-1">
                <span className="block text-sm font-medium text-cue-text">Using headphones?</span>
                <span className="block text-xs text-cue-muted">Turn off echo cancellation for better audio</span>
              </span>
              <span className={`relative inline-block h-6 w-11 flex-shrink-0 rounded-full transition-colors ${usingHeadphones ? 'bg-cue-lime' : 'bg-white/15'}`}>
                <span className={`absolute top-0.5 h-5 w-5 rounded-full transition-all ${usingHeadphones ? 'left-[22px] bg-cue-bg' : 'left-0.5 bg-white'}`} />
              </span>
            </button>
          </motion.div>
        </div>
      </div>

      <PermissionModal isOpen={showPermissionModal} onClose={() => setShowPermissionModal(false)} />
    </div>
  );
}
