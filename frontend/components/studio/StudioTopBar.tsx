'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { HelpCircle, MessageCircle, MonitorPlay, MoreHorizontal, Radio, Settings } from 'lucide-react';
import { SupportChat, openSupportChat } from '@/components/support';

import { Wordmark } from '@/components/tape/SiteChrome';
import { MyUploadLine } from '@/components/studio/upload/MyUploadLine';
import { LiveViewers } from '@/components/studio/LiveViewers';
import { useMyUpload } from '@/lib/recording/uploadProgressStore';
import { selfUploadLine } from '@/lib/recording/uploadProgress';
import { useCaptureHealth } from '@/hooks/useCaptureHealth';
import type { LiveStatus } from '@/hooks/useLiveStatus';
import { crewStatus, PRODUCER_NOTE, type StatusTone } from '@/lib/studio/statusLine';
import { useAudioOnly } from '@/lib/studio/recordingModeStore';
import { useTakeControl, useTickingValue } from '@/lib/studio/takeControlStore';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS, MENU, MENU_ITEM, ICON_BTN_SM } from '@/components/tape/ui';
import { StudioAnnouncer } from '@/components/studio/StudioAnnouncer';
import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { rovingKeyDown } from '@/lib/a11y/roving';

/**
 * The studio's top line (docs/redesign/STUDIO_RESEARCH.md). Users' top
 * complaint about studio apps is status that lies ("the UI told me, for the
 * full session, that it was recording"; "showing that I am live, but there was
 * no livestream"), so the status here comes from what is really happening:
 * the recorder's captured chunks (useCaptureHealth), the uploads, and the
 * streams the server is actually sending (useLiveStatus). Same wordmark as home.
 */


function useSince(startedAt: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (startedAt === null) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [startedAt]);
  return startedAt === null ? null : Math.max(0, now - startedAt);
}

const DOT: Record<StatusTone, string> = {
  recording: 'h-2.5 w-2.5 animate-pulse rounded-full bg-[#FF3B1F]',
  live: 'h-2.5 w-2.5 animate-pulse rounded-full bg-black',
  // Paused: two still bars, no pulse (the take is held, nothing is wrong).
  paused: 'h-2.5 w-2.5 rounded-[2px] border-x-[3px] border-black bg-transparent',
  idle: 'h-2 w-2 rounded-full bg-black/25',
};

/**
 * The crew's one status line (owner decision studio-scenes-when-needed):
 * "Recording · 12:03", "Live on YouTube, Twitch · 4:10", "Recording and live",
 * "Not recording"; a producer also reads that they are not seen or recorded.
 * Recording and saving problems replace it, since those are what to act on.
 */
function StatusLine({ roomRecording, readDurationMs, live, producer }: { roomRecording: boolean; readDurationMs: () => number; live: LiveStatus; producer: boolean }) {
  const health = useCaptureHealth();
  const audioOnly = useAudioOnly();
  const { paused } = useTakeControl();
  // The clock ticks here, not in HostView: only this line re-renders twice a second during a take.
  const durationMs = useTickingValue(readDurationMs, roomRecording && !paused);
  // After a take, your own upload replaces the idle line until it is safe to close (components/studio/upload/MyUploadLine.tsx).
  const upload = useMyUpload();
  // Mid-take only offline or low storage is said (recording carries on); after it, the upload itself.
  const save = selfUploadLine(upload);
  const liveMs = useSince(live.live ? live.startedAt : null);
  const note = producer ? <span className="text-[13px] font-normal text-[#4A4E55]"> · {PRODUCER_NOTE}</span> : null;

  if (roomRecording && health.state === 'stalled') {
    return <span role="alert" className="inline-flex items-center gap-2 rounded-full border-[1.5px] border-black bg-[#FF3B1F] px-3 py-1 text-[13px] font-semibold text-black">Not capturing · {audioOnly ? 'check your mic' : 'check your camera and mic'}</span>;
  }
  if (save && !roomRecording && (save.tone === 'failed' || !live.live)) return <MyUploadLine />;
  const st = crewStatus({ recording: roomRecording, recordingMs: durationMs, live: live.live, platforms: live.platforms, liveMs, audioOnly, paused });
  const text = roomRecording && health.state === 'starting' ? 'Starting to record…' : st.text;
  // A timer, not a status: the clock ticks every second and a live region would read each tick.
  // The moments themselves (recording started, on air) are said once by StudioAnnouncer.
  const line = (
    <span role="timer" className={`inline-flex min-w-0 items-center gap-2 text-[14px] tabular-nums ${st.tone === 'idle' ? 'text-[#4A4E55]' : 'font-medium'}`}>
      <span className={`shrink-0 ${DOT[st.tone]}`} aria-hidden="true" />
      <span className="min-w-0 truncate">{text}{note}</span>
    </span>
  );
  return roomRecording && save ? <span className="inline-flex min-w-0 items-center gap-3">{line}<MyUploadLine className="max-w-[360px]" /></span> : line;
}

/**
 * Live on a holding scene ("Starting soon", "Be right back"): how long it has
 * been up, amber after 5 minutes. Streamers report leaving one up for hours
 * by mistake until chat noticed (r/Twitch).
 */
function HoldingReminder({ scene }: { scene: string }) {
  const [since] = useState(() => Date.now());
  const [, tick] = useState(0);
  useEffect(() => { const t = window.setInterval(() => tick((n) => n + 1), 1000); return () => window.clearInterval(t); }, []);
  const sec = Math.floor((Date.now() - since) / 1000);
  const long = sec >= 300;
  return (
    <span role="timer" className={`hidden items-center gap-1.5 rounded-full border-[1.5px] px-3 py-1.5 text-[13px] font-medium tabular-nums sm:inline-flex ${long ? 'border-black bg-[#FFE7A3]' : 'border-[#C9CDD2] bg-white'}`}>
      Viewers see “{scene}” · {Math.floor(sec / 60)}:{String(sec % 60).padStart(2, '0')}
    </span>
  );
}

interface StudioTopBarProps {
  sessionId: string;
  title: string;
  isHost: boolean;
  /** Host or producer: can invite and see the stream state. */
  canRun: boolean;
  roomRecording: boolean;
  /** The recording clock in ms (useHostSession readRecordingMs); read by the status line as it ticks. */
  readRecordingMs: () => number;
  onSettings: () => void;
  onInvite: () => void;
  onLiveStream: () => void;
  /** The on-air scene's name when it is a holding scene (Starting soon, BRB). */
  holdingScene?: string;
  /** What is really going out (useLiveStatus, polled once by the studio). */
  live: LiveStatus;
  /** "Plan the stream" in More, while scenes are hidden (lib/studio/sceneVisibility.ts). */
  onPlanStream?: () => void;
  /** "Rehearse" beside Go live while nothing is live (components/studio/attendee/Rehearsal.tsx). */
  rehearse?: ReactNode;
}

export function StudioTopBar(p: StudioTopBarProps) {
  const { live } = p;
  const audioOnly = useAudioOnly();
  const { paused } = useTakeControl();
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  // Keyboard (WAI-ARIA menu button): focus moves in, arrows move, Escape and Tab close, focus returns to More.
  const menuBox = useFocusScope<HTMLDivElement>(menu, () => setMenu(false), { trap: false });
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menu]);

  return (
    <>
      {/* Phones (Meet / FaceTime mobile): the studio name and the actions on one line, the wordmark
          dropped, the recording status on its own line under them so nothing pushes the row wider
          than the screen. Landscape phones get a shorter bar and clear the notch. */}
      <header className="relative z-20 flex items-center gap-4 py-3 pl-[max(env(safe-area-inset-left),20px)] pr-[max(env(safe-area-inset-right),20px)] max-sm:flex-wrap max-sm:gap-x-2 max-sm:gap-y-1 max-sm:py-2 max-sm:pl-3 max-sm:pr-3 sm:pl-[max(env(safe-area-inset-left),24px)] sm:pr-[max(env(safe-area-inset-right),24px)] [@media(max-height:480px)]:py-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <Link href="/dashboard" aria-label="Back to Cue home" className={`shrink-0 rounded max-sm:hidden ${FOCUS}`}><Wordmark className="!text-[20px]" /></Link>
          <span className="text-black/25 max-sm:hidden" aria-hidden="true">/</span>
          <span className="truncate text-[15px] text-[#4A4E55]">{p.title}</span>
          {/* Everyone sees the mode, guests included: "is my camera being recorded?" is answered before they ask. */}
          {audioOnly && (
            <span role="status" title="Only sound is recorded. Cameras are for seeing each other." className="shrink-0 rounded-full border-[1.5px] border-black bg-white px-2.5 py-0.5 text-[12px] font-semibold">
              Audio only<span className="hidden font-normal text-[#4A4E55] md:inline"> · cameras not recorded</span>
            </span>
          )}
        </div>

        <StudioAnnouncer recording={p.roomRecording} paused={paused} live={live.live} platforms={live.platforms} />
        <div className="flex min-w-0 justify-center empty:hidden max-sm:order-last max-sm:basis-full max-sm:justify-start"><StatusLine roomRecording={p.roomRecording} readDurationMs={p.readRecordingMs} live={live} producer={p.canRun && !p.isHost} /></div>

        <div className="flex flex-1 items-center justify-end gap-2 max-sm:flex-none">
          {live.live && p.canRun && <LiveViewers sessionId={p.sessionId} />}
          {live.live && p.holdingScene && <HoldingReminder key={p.holdingScene} scene={p.holdingScene} />}
          {/* Live state is in the status line; this is the way into the stream's controls, amber when a destination fails. */}
          {!live.live && p.rehearse}
          {live.live && p.canRun ? (
            <button type="button" onClick={p.onLiveStream} aria-label="Manage stream" className={`${BTN_SECONDARY} max-sm:min-h-11 ${live.failing ? '!bg-[#FFB020]' : ''}`}>
              <Radio size={15} />{live.failing ? <span>{live.failing} of {live.destinations} failing</span> : <span className="max-sm:hidden">Stream</span>}
            </button>
          ) : p.canRun && (
            // Producers go live too, with the host's saved setups and only while the host is in (components/studio/producer/ProducerLivePanel.tsx).
            <button type="button" onClick={p.onLiveStream} aria-label="Go live" title={p.isHost ? 'Go live' : 'Go live with the host’s setup (while the host is in the studio)'} className={`${BTN_SECONDARY} max-sm:min-h-11`}><Radio size={15} /><span className="max-sm:hidden">Go live</span></button>
          )}
          <div ref={menuRef} className="relative">
            <button type="button" aria-label="More" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)} className={`${ICON_BTN_SM} max-sm:h-11 max-sm:w-11`}>
              <MoreHorizontal size={17} />
            </button>
            {menu && (
              <div ref={menuBox} role="menu" aria-label="More" onKeyDown={(e) => rovingKeyDown(e, '[role="menuitem"]', { orientation: 'vertical' })} className={`absolute right-0 top-full z-50 mt-2 w-52 ${MENU}`}>
                {p.onPlanStream && <button role="menuitem" type="button" onClick={() => { setMenu(false); p.onPlanStream?.(); }} className={MENU_ITEM}><MonitorPlay size={16} /> Plan the stream</button>}
                <button role="menuitem" type="button" onClick={() => { setMenu(false); p.onSettings(); }} className={MENU_ITEM}><Settings size={16} /> Settings</button>
                <button role="menuitem" type="button" onClick={() => { setMenu(false); openSupportChat(); }} className={MENU_ITEM}><MessageCircle size={16} /> Talk to a person</button>
                <a role="menuitem" href="/help/connect" target="_blank" rel="noreferrer" className={MENU_ITEM}><HelpCircle size={16} /> Help &amp; guides</a>
              </div>
            )}
          </div>
          <SupportChat page="studio" sessionId={p.sessionId} role={p.isHost ? 'host' : p.canRun ? 'producer' : 'guest'} trigger="none" />
          {p.canRun && <button type="button" onClick={p.onInvite} className={`${BTN_PRIMARY_SM} max-sm:min-h-11`}>Invite</button>}
        </div>
      </header>

      {live.dropped && (
        <div role="alert" className="relative z-20 mx-5 flex max-sm:mx-3 flex-wrap items-center gap-3 rounded-[16px] border-2 border-black bg-[#FF3B1F] px-4 py-2.5 text-[14px] font-medium text-black sm:mx-6">
          <span className="flex-1">Your stream stopped. Viewers are no longer seeing the show.</span>
          {p.canRun && <button type="button" onClick={() => { live.dismiss(); p.onLiveStream(); }} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px] font-semibold`}>Go live again</button>}
          <button type="button" onClick={live.dismiss} className={`rounded-full px-2 py-1 text-[13px] underline ${FOCUS}`}>Dismiss</button>
        </div>
      )}
    </>
  );
}
