'use client';

import { BTN_PRIMARY, FOCUS } from '@/components/tape/ui';
import { API_BASE_URL } from '@/lib/api-config';
import React, { useState, useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion } from 'framer-motion';
import Link from 'next/link';
import { HelpCircle } from 'lucide-react';
import { Wordmark } from '@/components/tape/SiteChrome';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useMediaSettings } from '@/contexts/MediaSettingsContext';
import { useMediaDevices } from '@/hooks/useMediaDevices';
import VideoPreview from '@/components/studio/VideoPreview';
import { StudioLoading } from '@/components/studio/StudioLoading';
import { useEffectPreview } from '@/hooks/useEffectPreview';
import { useDeviceCheckReport } from '@/hooks/useDeviceCheckReport';
import { useUplinkCheck } from '@/hooks/useUplinkCheck';
import { headphonesFromOutput } from '@/lib/studio/greenRoomChecks';
import { ReadinessList } from '@/components/studio/greenroom/ReadinessList';
import { PermissionHelp } from '@/components/studio/greenroom/PermissionHelp';
import { ConnectHelp } from '@/components/studio/greenroom/ConnectHelp';
import { GuestPhoto } from '@/components/studio/greenroom/GuestPhoto';
import { useAudioClock } from '@/hooks/useAudioClock';
import { tapeFontVars } from '@/components/tape/fonts';
import { SupportChat } from '@/components/support';
import { BookedRelease } from './BookedRelease';
import { useQuietEntry } from './useQuietEntry';
import { fetchConsent, sendConsent, type ConsentNotice } from '@/lib/studio/consent';
import { canPickSpeaker } from '@/lib/media/speaker';
import { facingOf, flipTarget } from '@/lib/mobile/camera';
import { useCameraResume } from '@/hooks/useCameraResume';
import { ResumeCameraPrompt } from '@/components/studio/ResumeCamera';
import { watchLevel } from '@/lib/audio/levelMeter';
import { logger } from '@/lib/logger';
import { OwnTitleField, useOwnTitle } from '@/components/studio/guest/OwnTitle';
import { useCameraLook } from '@/hooks/useCameraLook';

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
  /** The host set this session to record sound only. */
  audioOnly?: boolean;
  /** A meeting: transcribed, never recorded. */
  kind?: 'show' | 'meeting';
  /** A meeting's starting state (mtg-plain-call): 'off' = just a call; unset on older sessions (notes on). */
  meetingNotes?: 'off' | 'on';
}

/* Live mic level (0..1) from a stream — proves the mic works, the #1 job of a
   pre-join screen. Local Web Audio analyser; cleans up on stream change. */
function useMicLevel(stream: MediaStream | null, enabled: boolean): number {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!stream || !enabled) { setLevel(0); return; }
    const track = stream.getAudioTracks()[0];
    if (!track) { setLevel(0); return; }
    let smoothed = 0;
    // The page's shared meter (lib/audio/levelMeter.ts): ~15 readings a second, in 5% steps,
    // so the green room is not re-rendered 60 times a second for as long as it is open.
    const stop = watchLevel(track, (rms) => {
      smoothed = smoothed * 0.5 + Math.min(1, rms * 3.2) * 0.5;
      setLevel(Math.round(smoothed * 20) / 20);
    });
    return () => { stop(); };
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
  const [sessionData, setSessionData] = useState<{ session: LobbySession } | null>(null);
  const [sessionLoading, setSessionLoading] = useState(!!sessionId);
  // 'signin': nobody is signed in. 'denied': signed in but not on this
  // session (they need the join link). The server owns the answer.
  const [access, setAccess] = useState<'ok' | 'signin' | 'denied'>('ok');
  const [serverRole, setServerRole] = useState<'host' | 'producer' | 'guest' | null>(null);
  // Guests are told before they join that the show is recorded; joining is their agreement (backend utils/recordingConsent.ts).
  const [consent, setConsent] = useState<ConsentNotice | null>(null);
  useEffect(() => { if (serverRole === 'guest') void fetchConsent(sessionId).then(setConsent); }, [serverRole, sessionId]);
  // The line shows from the first paint (the host's name fills in when it arrives), so pressing Join is always an informed yes.
  const isMeeting = sessionData?.session.kind === 'meeting';
  // A meeting records nothing, so there is no recording consent to give; its notice is below.
  // Their title on screen, optional (guest/OwnTitle.tsx): saved as they join, never holding the join up.
  const ownTitle = useOwnTitle(sessionId, user?.id, serverRole === 'guest');
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const saveTitle = async () => {
    if (serverRole !== 'guest' || titleDraft === null || titleDraft.trim() === (ownTitle.title ?? '')) return;
    const failed = await ownTitle.save(titleDraft);
    if (failed) logger.warn('[green-room] title not saved on join', { failed });
  };
  const agreeOnJoin = async () => {
    if (serverRole === 'guest' && !isMeeting && !consent?.agreed) await sendConsent(sessionId, true, 'join');
    await saveTitle();
  };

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

  // A big meeting starts with the switches off; whatever the person leaves them at is what they join with.
  const quietEntry = useQuietEntry({ sessionId, meeting: isMeeting, role: serverRole, ready: Boolean(stream), cameraOn: cameraEnabled, micOn: microphoneEnabled, toggleCamera, toggleMic: toggleMicrophone });
  const micLevel = useMicLevel(stream, microphoneEnabled);
  // iOS stops the preview camera while the tab is in the background: offer the one-tap way back.
  const cameraResume = useCameraResume(stream, cameraEnabled);
  // A camera pick reopens the preview once the hook holds the new id (requestMediaStream reads the selection
  // from its own state, so calling it in the same tick as selectCamera reopened the old camera).
  const reopenCamera = useRef(false);
  useEffect(() => {
    if (!reopenCamera.current) return;
    reopenCamera.current = false;
    void requestMediaStream(true, microphoneEnabled);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCamera]);
  const pickCamera = (id: string) => {
    if (id === selectedCamera) { void requestMediaStream(true, microphoneEnabled); return; }
    reopenCamera.current = true;
    selectCamera(id);
  };
  const flipTo = flipTarget(cameras, stream?.getVideoTracks()[0]?.getSettings().deviceId ?? selectedCamera);
  useEffect(() => { if (!heard && microphoneEnabled && micLevel > 0.08) setHeard(true); }, [heard, microphoneEnabled, micLevel]);
  const uplink = useUplinkCheck(Boolean(stream));
  // Checked once the mic is open: a frozen audio clock makes the meter read silence (lib/media/audioClock).
  const soundClock = useAudioClock(Boolean(stream));
  const [helpOpen, setHelpOpen] = useState(false);
  const speakerLabel = speakers.find((d) => d.deviceId === selectedSpeaker)?.label ?? speakers[0]?.label;
  const micLabel = microphones.find((d) => d.deviceId === selectedMicrophone)?.label;
  const headphones = headphonesAnswer ?? headphonesFromOutput(speakerLabel, micLabel);
  useDeviceCheckReport({
    sessionId, role: serverRole, stream, cameraEnabled, microphoneEnabled, micLevel,
    headphones, uplinkMbps: uplink.state === 'done' ? uplink.mbps : undefined,
  });

  // Live effect (blur, background, green screen) on the preview: hooks/useEffectPreview.
  const { look: cameraLook } = useCameraLook();
  const previewStream = useEffectPreview(stream, mediaSettings.videoEffect, cameraLook);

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
    await agreeOnJoin();
    setTimeout(onEnter, 150);
  };

  // Cameras are optional (about 40% keep theirs off): nobody is stuck behind the permission step.
  const handleJoinWithoutDevices = async () => {
    if (!userName.trim()) { setNameError(true); return; }
    setIsJoining(true);
    updateMediaSettings({ cameraEnabled: false, microphoneEnabled: false });
    sessionStorage.setItem('studio_setup_config', JSON.stringify({ userName, userRole }));
    await agreeOnJoin();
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
      <div className="flex min-h-dvh items-center justify-center bg-white px-4 text-center text-black">
        <div className="max-w-sm">
          <h1 className="mb-2 font-tape-display text-[28px] font-semibold tracking-tight text-black">
            {signin ? 'Sign in to enter' : 'You are not on this session yet'}
          </h1>
          <p className="mb-6 text-[15px] text-[#4A4E55]">
            {signin ? 'Sign in, or open the join link the host sent you.' : 'Open the join link the host sent you to get a seat.'}
          </p>
          {signin && (
            <button onClick={() => router.push(`/signin?redirect=${encodeURIComponent(`/studio/${sessionId}`)}`)} className={BTN_PRIMARY}>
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
  // overflow-x-clip, not hidden: hidden made this box a scroll container that never scrolls, so the
  // phone's sticky Join button below never stuck and sat under the fold at 390 px (audit 2026-12-04 #20).
  return (
    <div className={`${tapeFontVars} min-h-dvh overflow-x-clip bg-white pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] font-tape text-black`}>
      {/* Same top line as home and the site (components/tape/SiteChrome Wordmark): quiet, no divider, no boxed logo. */}
      <header className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-5 py-5 max-sm:gap-2 max-sm:px-4 max-sm:py-3 sm:px-8 [@media(max-height:480px)]:py-2">
        <div className="flex min-w-0 items-center gap-3">
          <Link href="/dashboard" aria-label="Back to Cue home" className="shrink-0 rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black">
            <Wordmark />
          </Link>
          <span className="text-[18px] text-black/25" aria-hidden="true">/</span>
          <span className="truncate text-[15px] text-[#4A4E55]">{studioName}</span>
        </div>
        {/* Answers on the page first (ConnectHelp, Contact us at its foot), and a real person through SupportChat. */}
        <div className="flex shrink-0 items-center gap-4 max-sm:gap-2">
        <SupportChat page="green-room" sessionId={sessionId} role={serverRole}
          checks={{ camera: ready ? cameraEnabled : null, micHeard: microphoneEnabled ? heard : null, headphones, uplinkMbps: uplink.state === 'done' ? uplink.mbps : null, permission: perm }} />
        <button type="button" onClick={() => setHelpOpen(true)} aria-label="Need help?" aria-haspopup="dialog" className={`flex min-h-11 shrink-0 items-center gap-1.5 rounded text-[15px] text-[#4A4E55] transition-colors hover:text-black ${FOCUS}`}>
          <HelpCircle className="h-4 w-4" aria-hidden="true" /> <span className="max-sm:hidden">Need help?</span>
        </button>
        </div>
      </header>
      <ConnectHelp open={helpOpen} onClose={() => setHelpOpen(false)} sound={soundClock} />

      {/* dvh: on phones the plain viewport height includes the browser bars, which pushed the centred card under them. */}
      <div className="flex min-h-[calc(100dvh-5rem)] items-center justify-center px-4 pb-10 max-sm:items-start max-sm:pb-4 sm:px-6">
        <div className="grid w-full max-w-5xl items-start gap-10 max-lg:gap-6 lg:grid-cols-[1fr_1.35fr]">
          {/* Preview first on phones; beside the panel on wide screens (Meet, Zoom and Riverside's layout). Before the camera is
              allowed, phones show the title and name first and the permission card under them. */}
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }} className={`${ready ? 'order-first' : 'order-last'} min-w-0 lg:order-last lg:pt-12`}>
            {ready ? (
              <div className="relative overflow-hidden rounded-[28px] border-2 border-black bg-black shadow-[0_6px_0_0_#000] max-sm:rounded-[22px] [@media(max-height:480px)]:mx-auto [@media(max-height:480px)]:max-w-[110dvh]">
                <ResumeCameraPrompt stalled={cameraResume.stalled} className="absolute inset-x-0 top-1/2 z-10 -translate-y-1/2"
                  onResume={async () => { await requestMediaStream(true, microphoneEnabled); cameraResume.clear(); }} />
                <VideoPreview
                  stream={previewStream || stream}
                  cameraEnabled={cameraEnabled}
                  microphoneEnabled={microphoneEnabled}
                  onToggleCamera={() => { quietEntry.touched(); void toggleCamera(); }}
                  onToggleMicrophone={() => { quietEntry.touched(); toggleMicrophone(); }}
                  quality={getQualityLabel()}
                  photo={user?.picture}
                />
              </div>
            ) : perm === 'unknown' ? (
              <div className="min-h-[320px] rounded-[28px] bg-[#F6F7F8] max-sm:min-h-[220px]" aria-hidden="true" />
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
            {/* Guests are told up front what is recorded (podcast guests are advised to ask the host; here they need not). */}
            {/* Producers (Riverside's producer seat, StreamYard's producer mode): off stage, never recorded. */}
            {userRole === 'producer' && (
              <p role="note" className="mt-3 rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[14px] text-black">
                <span className="font-semibold">You run the show from off stage.</span> Your camera stays off and you are never recorded or heard on the stream. Hold the talk button (or Space) to talk to the host, one person, or everyone in the studio. Everyone sees you listed as not recorded.
              </p>
            )}
            {sessionData?.session.audioOnly && userRole !== 'producer' && (
              <p role="note" className="mt-3 rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[14px] text-black">
                <span className="font-semibold">Audio only.</span> Only your mic is recorded. Your camera is optional and is never recorded.
              </p>
            )}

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
            {serverRole === 'guest' && <OwnTitleField value={titleDraft ?? ownTitle.title ?? ''} onChange={setTitleDraft} />}
            <GuestPhoto name={userName} />
            {isMeeting && (
              <p role="note" data-testid="green-room-meeting" className="mt-3 rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[14px] text-black">
                {sessionData?.session.meetingNotes === 'off'
                  ? <><span className="font-semibold">Just a call — nothing is transcribed.</span> If the host turns on notes, everyone is told in the call.</>
                  : <><span className="font-semibold">Transcribing this meeting — no audio or video is saved.</span> What people say is kept as text for the host. You can turn off transcription of your mic once you are in.</>}
                {quietEntry.quiet && <span data-testid="green-room-quiet"> This is a big meeting, so your mic and camera start off. Turn them on if you like; you join as you leave them.</span>}
              </p>
            )}
            {serverRole === 'guest' && !isMeeting && <BookedRelease sessionId={sessionId} fromUrl={searchParams.get('b')} isGuest />}
            {serverRole === 'guest' && !isMeeting && (
              <p role="note" data-testid="green-room-consent" className="mt-3 rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[14px] text-black">
                {consent?.text ?? 'This show is recorded. By joining the stage you agree to be recorded and to the host’s use of the recording.'}
                {consent?.termsUrl && <> <a href={consent.termsUrl} target="_blank" rel="noopener noreferrer" className={`underline underline-offset-2 ${FOCUS}`}>{consent.hostName}&apos;s terms</a></>}
              </p>
            )}

            {ready && (
              <div className="mt-4">
                <ReadinessList
                  cameras={cameras} microphones={microphones} speakers={canPickSpeaker() ? speakers : []}
                  flip={flipTo && cameraEnabled ? { label: facingOf(flipTo.label) === 'back' ? 'Use back camera' : 'Use front camera', onFlip: () => pickCamera(flipTo.deviceId) } : null}
                  selectedCamera={selectedCamera} selectedMicrophone={selectedMicrophone} selectedSpeaker={selectedSpeaker}
                  onCamera={pickCamera}
                  onMicrophone={(id) => { selectMicrophone(id); setHeard(false); void requestMediaStream(cameraEnabled, true); }}
                  onSpeaker={selectSpeaker}
                  cameraOn={cameraEnabled} micOn={microphoneEnabled} micLevel={micLevel} heard={heard} micStream={stream}
                  headphones={headphones} onHeadphones={answerHeadphones}
                  uplink={uplink} sound={soundClock}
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
              <button type="button" onClick={() => void handleJoinWithoutDevices()} disabled={isJoining} className="mt-5 w-full rounded-full py-2.5 text-[14px] font-medium text-[#4A4E55] underline underline-offset-4 hover:text-black disabled:opacity-50">
                {isJoining ? 'Joining…' : 'Join without camera or mic'}
              </button>
            )}
          </motion.div>
        </div>
      </div>
    </div>
  );
}
