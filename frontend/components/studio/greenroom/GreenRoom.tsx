'use client';

import { API_BASE_URL } from '@/lib/api-config';
import React, { useState, useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import Link from 'next/link';
import { MessageCircle, HelpCircle } from 'lucide-react';
import { Wordmark } from '@/components/tape/SiteChrome';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useMediaSettings } from '@/contexts/MediaSettingsContext';
import { useMediaDevices } from '@/hooks/useMediaDevices';
import VideoPreview from '@/components/studio/VideoPreview';
import { StudioLoading } from '@/components/studio/StudioLoading';
import { LocalVideoTrack } from 'livekit-client';
import type { BackgroundProcessor } from '@livekit/track-processors';
import { ChromaKeyProcessor } from '@/lib/video/ChromaKeyProcessor';
import { useDeviceCheckReport } from '@/hooks/useDeviceCheckReport';
import { useUplinkCheck } from '@/hooks/useUplinkCheck';
import { headphonesFromOutput } from '@/lib/studio/greenRoomChecks';
import { ReadinessList } from '@/components/studio/greenroom/ReadinessList';
import { PermissionHelp } from '@/components/studio/greenroom/PermissionHelp';
import { tapeFontVars } from '@/components/tape/fonts';

interface GreenRoomProps {
  /** The session's id (the address may be its slug; the studio page resolves it). */
  sessionId: string;
  /** Called when they press Enter studio: the studio page swaps to the studio at the same address. */
  onEnter: () => void;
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
      let last = 0;
      const tick = (now: number = performance.now()) => {
        // RMS of the time-domain waveform = perceived loudness, then scale up
        // (speech rarely maxes the range) and smooth so the bars feel natural.
        analyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i++) { const v = (data[i] - 128) / 128; sumSq += v * v; }
        const rms = Math.sqrt(sumSq / data.length);
        const lvl = Math.min(1, rms * 3.2); // boost: speaking ~0.05-0.3 rms → visible
        smoothed = smoothed * 0.5 + lvl * 0.5;
        // ~15 updates a second, in 5% steps: setting state every frame re-rendered
        // the whole green room 60 times a second for as long as it was open.
        if (now - last >= 66) { last = now; setLevel(Math.round(smoothed * 20) / 20); }
        raf = requestAnimationFrame(tick);
      };
      tick();
    } catch { /* AudioContext unavailable — meter just stays flat */ }
    return () => { cancelAnimationFrame(raf); ctx?.close().catch(() => {}); };
  }, [stream, enabled]);
  return level;
}

/**
 * The green room, shown by the studio page at the studio's own address
 * (/studio/<slug>) before someone enters, so there is no separate /lobby page.
 */
export function GreenRoom({ sessionId, onEnter }: GreenRoomProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const guestNameParam = searchParams.get('name') || '';
  const { user } = useUserProfile();
  const { settings: mediaSettings, updateSettings: updateMediaSettings } = useMediaSettings();
  // Camera/mic permission as the browser reports it; the prompt is only fired after the person asks (PermissionHelp).
  const [perm, setPerm] = useState<'unknown' | 'granted' | 'prompt' | 'denied'>('unknown');
  // Their own answer to "wearing headphones?", which wins over what the device name suggests.
  const [headphonesAnswer, setHeadphonesAnswer] = useState<boolean | null>(null);
  const [heard, setHeard] = useState(false);
  const [isJoining, setIsJoining] = useState(false);
  const [userName, setUserName] = useState(guestNameParam);
  const [nameError, setNameError] = useState(false);
  const [userRole, setUserRole] = useState<'host' | 'producer' | 'guest'>('guest');
  const [showHelpDropdown, setShowHelpDropdown] = useState(false);
  const [sessionData, setSessionData] = useState<{ session: LobbySession } | null>(null);
  const [sessionLoading, setSessionLoading] = useState(!!sessionId);
  // 'signin': nobody is signed in. 'denied': signed in but not on this
  // session (they need the join link). The server owns the answer.
  const [access, setAccess] = useState<'ok' | 'signin' | 'denied'>('ok');
  const [serverRole, setServerRole] = useState<'host' | 'producer' | 'guest' | null>(null);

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
    cameraEnabled, microphoneEnabled, stream, isLoading,
    requestMediaStream, selectCamera, selectMicrophone, selectSpeaker,
    toggleCamera, toggleMicrophone,
  } = useMediaDevices();

  const micLevel = useMicLevel(stream, microphoneEnabled);
  useEffect(() => { if (!heard && microphoneEnabled && micLevel > 0.08) setHeard(true); }, [heard, microphoneEnabled, micLevel]);
  const uplink = useUplinkCheck(Boolean(stream));
  const speakerLabel = speakers.find((d) => d.deviceId === selectedSpeaker)?.label ?? speakers[0]?.label;
  const micLabel = microphones.find((d) => d.deviceId === selectedMicrophone)?.label;
  const headphones = headphonesAnswer ?? headphonesFromOutput(speakerLabel, micLabel);
  useDeviceCheckReport({
    sessionId, role: serverRole, stream, cameraEnabled, microphoneEnabled, micLevel,
    headphones, uplinkMbps: uplink.state === 'done' ? uplink.mbps : undefined,
  });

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
      if (!aiEffect) { teardownAi(); setPreviewStream(stream); return; }
      // Loaded only when an AI effect is on (MediaPipe is heavy).
      const { BackgroundProcessor: makeProcessor, supportsModernBackgroundProcessors } = await import('@livekit/track-processors');
      if (!supportsModernBackgroundProcessors()) { teardownAi(); setPreviewStream(stream); return; }
      try {
        if (previewTrackRef.current && processorRef.current) {
          await processorRef.current.switchTo(aiOpts);
        } else {
          const lvt = new LocalVideoTrack(src.clone());
          const proc = makeProcessor({ ...aiOpts, segmenterOptions: { delegate: 'GPU' } }, undefined);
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
    try {
      const saved = localStorage.getItem(HEADPHONES_STORAGE_KEY);
      if (saved !== null) setHeadphonesAnswer(saved === 'true');
    } catch { /* storage blocked: they are simply asked again */ }
  }, []);

  // Only open the camera straight away when the browser already allows it; otherwise explain first (PermissionHelp).
  // Runs once: it used to re-run whenever requestMediaStream changed (the device list refreshes after
  // access is granted), opening the camera a second time and stopping the one the Allow click opened,
  // which in Safari sometimes left no picture at all (found 2026-11-14 with WebKit).
  // It waits for the device list, so a saved camera choice is used.
  const requestRef = useRef(requestMediaStream);
  requestRef.current = requestMediaStream;
  const permChecked = useRef(false);
  useEffect(() => {
    if (isLoading || permChecked.current) return;
    let alive = true;
    const read = async () => {
      try {
        const [cam, mic] = await Promise.all([
          navigator.permissions.query({ name: 'camera' as PermissionName }),
          navigator.permissions.query({ name: 'microphone' as PermissionName }),
        ]);
        if (!alive) return;
        permChecked.current = true; // set only when it really ran (dev mounts effects twice)
        if (cam.state === 'granted' && mic.state === 'granted') { setPerm('granted'); void requestRef.current(true, true); }
        else setPerm(cam.state === 'denied' || mic.state === 'denied' ? 'denied' : 'prompt');
      } catch {
        if (alive) { permChecked.current = true; setPerm('prompt'); } // Firefox and Safari cannot report it: ask with one click
      }
    };
    void read();
    return () => { alive = false; };
  }, [isLoading]);

  const answerHeadphones = (on: boolean) => {
    setHeadphonesAnswer(on);
    try { localStorage.setItem(HEADPHONES_STORAGE_KEY, String(on)); } catch { /* not remembered, that is all */ }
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
    updateMediaSettings({ selectedCamera, selectedMicrophone, selectedSpeaker, cameraEnabled, microphoneEnabled, usingHeadphones: headphones === true });
    sessionStorage.setItem('studio_setup_config', JSON.stringify({ userName, userRole }));
    setTimeout(onEnter, 150);
  };

  // Cameras are optional (about 40% keep theirs off): nobody is stuck behind the permission step.
  const handleJoinWithoutDevices = () => {
    if (!userName.trim()) { setNameError(true); return; }
    setIsJoining(true);
    updateMediaSettings({ cameraEnabled: false, microphoneEnabled: false });
    sessionStorage.setItem('studio_setup_config', JSON.stringify({ userName, userRole }));
    setTimeout(onEnter, 150);
  };

  const [asking, setAsking] = useState(false);
  const handleAllowAccess = async () => {
    setAsking(true);
    try {
      const got = await requestMediaStream(true, true);
      setPerm(got ? 'granted' : 'denied');
    } finally { setAsking(false); }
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
            <button onClick={() => router.push(`/signin?redirect=${encodeURIComponent(`/studio/${sessionId}`)}`)} className="rounded-full bg-cue-lime px-6 py-3 text-sm font-medium text-cue-bg transition-all hover:brightness-105">
              Sign in
            </button>
          )}
        </div>
      </div>
    );
  }

  const ready = Boolean(stream);
  const PRIMARY = 'rounded-full border-2 border-black bg-[#C7F000] font-semibold text-black shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[3px] active:shadow-[0_1px_0_0_#000] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

  /* The green room in the light tape theme (owner, 2026-11-12). One screen, one button: the checks in
     ReadinessList run by themselves and only speak up when something needs a look. */
  return (
    <div className={`${tapeFontVars} min-h-screen overflow-x-hidden bg-white font-tape text-black`}>
      {/* Same top line as home and the site (components/tape/SiteChrome Wordmark): quiet, no divider, no boxed logo. */}
      <header className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-5 py-5 sm:px-8">
        <div className="flex min-w-0 items-center gap-3">
          <Link href="/dashboard" aria-label="Back to Cue home" className="shrink-0 rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black">
            <Wordmark />
          </Link>
          <span className="text-[18px] text-black/25" aria-hidden="true">/</span>
          <span className="truncate text-[15px] text-[#4A4E55]">{studioName}</span>
        </div>
        <div className="relative shrink-0">
          <button onClick={() => setShowHelpDropdown((s) => !s)} className="flex items-center gap-1.5 rounded text-[15px] text-[#4A4E55] transition-colors hover:text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black">
            <HelpCircle className="h-4 w-4" /> Need help?
          </button>
          <AnimatePresence>
            {showHelpDropdown && (
              <>
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-40" onClick={() => setShowHelpDropdown(false)} />
                <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}
                  className="absolute right-0 top-full z-50 mt-2 w-56 overflow-hidden rounded-[16px] border-2 border-black bg-white shadow-[0_4px_0_0_#000]">
                  <button className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-[#F6F7F8]"><MessageCircle className="h-5 w-5 text-[#4A4E55]" /> Chat support</button>
                  <button className="flex w-full items-center gap-3 border-t border-black/10 px-4 py-3 text-left transition-colors hover:bg-[#F6F7F8]"><HelpCircle className="h-5 w-5 text-[#4A4E55]" /> How to connect</button>
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </div>
      </header>

      <div className="flex min-h-[calc(100vh-5rem)] items-center justify-center px-4 pb-10 sm:px-6">
        <div className="grid w-full max-w-5xl items-start gap-10 lg:grid-cols-[1fr_1.35fr]">
          {/* Preview first on phones; beside the panel on wide screens (Meet, Zoom and Riverside's layout). Before the camera is
              allowed, phones show the title and name first and the permission card under them. */}
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }} className={`${ready ? 'order-first' : 'order-last'} min-w-0 lg:order-last lg:pt-12`}>
            {ready ? (
              <div className="overflow-hidden rounded-[28px] border-2 border-black bg-black shadow-[0_6px_0_0_#000]">
                <VideoPreview
                  stream={previewStream || stream}
                  cameraEnabled={cameraEnabled}
                  microphoneEnabled={microphoneEnabled}
                  onToggleCamera={toggleCamera}
                  onToggleMicrophone={toggleMicrophone}
                  quality={getQualityLabel()}
                />
              </div>
            ) : perm === 'unknown' ? (
              <div className="min-h-[320px] rounded-[28px] bg-[#F6F7F8]" aria-hidden="true" />
            ) : (
              <PermissionHelp blocked={perm === 'denied'} asking={asking} onAllow={() => void handleAllowAccess()} />
            )}
          </motion.div>

          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, delay: 0.06 }} className="w-full min-w-0">
            <p className="inline-flex items-center rounded-full border-[1.5px] border-black bg-[#C7F000] px-2.5 py-0.5 text-[12px] font-semibold">Green room</p>
            <h1 className="mt-3 font-tape-display text-[clamp(2rem,3.4vw,2.75rem)] font-medium leading-[1.05] tracking-[-0.02em]">Ready when you are</h1>
            <p className="mt-2 text-[15px] text-[#4A4E55]">
              Joining {studioName} as <span className="font-medium capitalize text-black">{userRole}</span>.
            </p>

            <label className={`mt-6 flex h-12 items-center gap-3 rounded-[14px] border-[1.5px] bg-white px-4 transition-shadow ${nameError ? 'border-[#FF3B1F]' : 'border-black focus-within:shadow-[0_0_0_3px_#C7F000]'}`}>
              <span className="sr-only">Your name</span>
              <input
                type="text"
                value={userName}
                onChange={(e) => { setUserName(e.target.value); setNameError(false); }}
                onKeyDown={(e) => { if (e.key === 'Enter' && ready) handleJoin(); }}
                placeholder="Enter your name"
                className="flex-1 bg-transparent text-base outline-none placeholder:text-[#6B6F76]"
              />
            </label>
            {nameError && <p className="mt-1.5 text-[13px] text-[#C42A14]">Add your name so others know who you are.</p>}

            {ready && (
              <div className="mt-4">
                <ReadinessList
                  cameras={cameras} microphones={microphones} speakers={speakers}
                  selectedCamera={selectedCamera} selectedMicrophone={selectedMicrophone} selectedSpeaker={selectedSpeaker}
                  onCamera={(id) => { selectCamera(id); void requestMediaStream(true, microphoneEnabled); }}
                  onMicrophone={(id) => { selectMicrophone(id); setHeard(false); void requestMediaStream(cameraEnabled, true); }}
                  onSpeaker={selectSpeaker}
                  cameraOn={cameraEnabled} micOn={microphoneEnabled} micLevel={micLevel} heard={heard} micStream={stream}
                  headphones={headphones} onHeadphones={answerHeadphones}
                  uplink={uplink}
                />
              </div>
            )}

            {/* Until the camera is allowed, the one action is in the permission card beside this. */}
            {/* On phones the join button stays at the bottom of the screen while the checks scroll (Meet's mobile pre-join). */}
            {ready && (
              <div className="sticky bottom-0 z-10 -mx-4 mt-5 bg-white/95 px-4 pb-[max(env(safe-area-inset-bottom),12px)] pt-3 backdrop-blur sm:-mx-6 sm:px-6 lg:static lg:mx-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none">
                <button onClick={handleJoin} disabled={isJoining} className={`flex w-full items-center justify-center gap-2 py-3.5 text-base ${PRIMARY}`}>
                  {isJoining ? 'Joining…' : <>{ctaLabel} →</>}
                </button>
              </div>
            )}
            {ready && <p className="mt-2.5 text-center text-[13px] text-[#6B6F76]">Nothing here is required. You can change any of it inside the studio too.</p>}
            {!ready && (
              <button type="button" onClick={handleJoinWithoutDevices} disabled={isJoining} className="mt-5 w-full rounded-full py-2.5 text-[14px] font-medium text-[#4A4E55] underline underline-offset-4 hover:text-black disabled:opacity-50">
                {isJoining ? 'Joining…' : 'Join without camera or mic'}
              </button>
            )}
          </motion.div>
        </div>
      </div>
    </div>
  );
}
