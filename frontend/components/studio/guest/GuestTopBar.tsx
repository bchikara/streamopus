'use client';

import { useEffect, useRef, useState } from 'react';
import { HelpCircle } from 'lucide-react';
import { Wordmark } from '@/components/tape/SiteChrome';
import { CHIP, ICON_BTN_SM } from '@/components/tape/ui';
import { SupportChat } from '@/components/support';
import { MyUploadLine } from '@/components/studio/upload/MyUploadLine';
import { useMyUpload } from '@/lib/recording/uploadProgressStore';
import { selfUploadLine } from '@/lib/recording/uploadProgress';
import { useCaptureHealth } from '@/hooks/useCaptureHealth';
import { useLiveStatus } from '@/hooks/useLiveStatus';
import { useAudioOnly } from '@/lib/studio/recordingModeStore';
import { useTakeControl, useTickingValue } from '@/lib/studio/takeControlStore';
import type { Place } from '@/lib/studio/routing';
import { clock, guestStatus } from '@/lib/studio/statusLine';

/**
 * The guest's top line. Riverside's guest view and Zoom's participant view
 * answer "am I being recorded?" in one fixed place at the top, and StreamYard
 * gives guests a plain LIVE badge; nothing here is a control the guest cannot
 * use (no Go live, no Invite). The wordmark is not a link: one stray click
 * must not drop a guest out of a live show (the Leave button asks first).
 */

/**
 * One status, worded for the guest (owner decision studio-scenes-when-needed):
 * "You're being recorded" with a red dot, "You're live", "Not recording", and
 * backstage "Backstage · not seen or recorded". Their own take uploading
 * afterwards ("Safe to close" once done) and a stalled capture replace it.
 */
/**
 * True for a few seconds after a guest is brought from backstage onto the
 * stage. Being brought on is said here, in the status line that already
 * answers "where am I", instead of a toast: on a phone the toast sat over the
 * bottom tile's name tag (studio leftovers #8). Meet's mobile call screen
 * keeps such state in its fixed chrome, not over the video.
 */
function useJustOnStage(place: Place | null): boolean {
  const [on, setOn] = useState(false);
  const prev = useRef(place);
  useEffect(() => {
    const was = prev.current;
    prev.current = place;
    if (was !== 'backstage' || place !== 'stage') { if (place !== 'stage') setOn(false); return; }
    setOn(true);
    const t = window.setTimeout(() => setOn(false), 6000);
    return () => window.clearTimeout(t);
  }, [place]);
  return on;
}

function RecordingStatus({ recording, roomRecording, live, place, readDurationMs }: { recording: boolean; roomRecording: boolean; live: boolean; place: Place | null; readDurationMs: () => number }) {
  const health = useCaptureHealth();
  const upload = useMyUpload();
  const audioOnly = useAudioOnly();
  const { paused } = useTakeControl();
  // Ticks here only, so the guest studio is not re-rendered by the clock.
  const durationMs = useTickingValue(readDurationMs, recording && !paused);
  const justOn = useJustOnStage(place);
  if (recording && health.state === 'stalled') {
    return <span role="alert" className="inline-flex items-center gap-2 rounded-full border-[1.5px] border-black bg-[#FF3B1F] px-3 py-1 text-[13px] font-semibold text-black">Not capturing · {audioOnly ? 'check your mic' : 'check your camera and mic'}</span>;
  }
  // After a take, their own upload replaces the line until it is safe to close (backstage says it there instead).
  if (!recording && place !== 'backstage' && selfUploadLine(upload)) return <MyUploadLine />;
  const st = guestStatus({ place, recording, live, audioOnly, paused, roomRecording });
  if (justOn && st.tone === 'idle') {
    return (
      <span role="status" aria-live="polite" data-testid="guest-on-stage-line" className="inline-flex items-center gap-2 rounded-full border-[1.5px] border-black bg-[#C7F000] px-3 py-1 text-[13px] font-semibold">
        <span className="h-2 w-2 shrink-0 rounded-full bg-black" aria-hidden="true" />You’re on stage<span className="font-medium max-sm:hidden"> · everyone in the show can see and hear you</span>
      </span>
    );
  }
  if (st.tone === 'paused') {
    // Paused for everyone (the host paused the take): calm, no red, the clock held where it stopped.
    return (
      <span role="status" aria-live="polite" className="inline-flex items-center gap-2 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-semibold tabular-nums">
        <span className="h-2.5 w-2.5 shrink-0 rounded-[2px] border-x-[3px] border-black" aria-hidden="true" />
        <span>{st.text}</span>
        {durationMs > 0 && <span className="font-medium text-[#4A4E55] max-sm:hidden">{clock(durationMs)}</span>}
      </span>
    );
  }
  if (st.tone === 'recording') {
    // Offline or low on storage mid-take: a calm note beside the pill (recording carries on).
    const note = recording && selfUploadLine(upload) ? <MyUploadLine className="max-w-[360px]" /> : null;
    const pill = (
      <span role="status" aria-live="polite" className="inline-flex items-center gap-2 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-semibold tabular-nums">
        <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[#FF3B1F]" aria-hidden="true" />
        {/* Its own element, so the words stay one readable line apart from the clock beside them. */}
        <span>{st.text}</span>
        {durationMs > 0 && <span className="font-medium text-[#4A4E55] max-sm:hidden">{clock(durationMs)}</span>}
      </span>
    );
    return note ? <span className="inline-flex min-w-0 items-center gap-3">{pill}{note}</span> : pill;
  }
  if (st.tone === 'live') {
    return (
      <span role="status" aria-live="polite" className="inline-flex items-center gap-2 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-semibold">
        <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-black" aria-hidden="true" />{st.text}
      </span>
    );
  }
  return (
    <span role="status" aria-live="polite" className={`inline-flex items-center gap-1.5 ${CHIP}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-black/30" aria-hidden="true" /> {st.text}
    </span>
  );
}

interface GuestTopBarProps {
  sessionId: string;
  title: string;
  recording: boolean;
  /** The stage is recording, even when this guest is backstage and not in it. */
  roomRecording?: boolean;
  /** The recording clock in ms (useHostSession readRecordingMs). */
  readDurationMs: () => number;
  /** On stage or backstage: backstage a guest is in neither the recording nor the stream. */
  place: Place | null;
}

export function GuestTopBar({ sessionId, title, recording, roomRecording = false, readDurationMs, place }: GuestTopBarProps) {
  const live = useLiveStatus(sessionId, true);
  const audioOnly = useAudioOnly();
  return (
    <header className="relative z-20 grid grid-cols-[1fr_auto_1fr] items-center gap-4 pb-3 pl-[max(env(safe-area-inset-left),20px)] pr-[max(env(safe-area-inset-right),20px)] pt-[max(env(safe-area-inset-top),12px)] max-sm:gap-2 max-sm:pl-[max(env(safe-area-inset-left),12px)] max-sm:pr-[max(env(safe-area-inset-right),12px)] [@media(max-height:480px)]:pb-1 [@media(max-height:480px)]:pt-[max(env(safe-area-inset-top),4px)]">
      <div className="flex min-w-0 items-center gap-3">
        {/* Phones: the session name is what a guest needs; the wordmark returns on wider screens (host top bar does the same). */}
        <Wordmark className="!text-[20px] shrink-0 max-sm:hidden" />
        <span className="text-black/25 max-sm:hidden" aria-hidden="true">/</span>
        <span className="truncate text-[15px] text-[#4A4E55]" title={title}>{title}</span>
        {audioOnly && (
          <span role="status" title="Only sound is recorded. Cameras are for seeing each other." className="shrink-0 rounded-full border-[1.5px] border-black bg-white px-2.5 py-0.5 text-[12px] font-semibold">
            Audio only<span className="hidden font-normal text-[#4A4E55] lg:inline"> · cameras not recorded</span>
          </span>
        )}
      </div>

      <div className="flex justify-center"><RecordingStatus recording={recording} roomRecording={roomRecording} live={live.live} place={place} readDurationMs={readDurationMs} /></div>

      <div className="flex items-center justify-end gap-2">
        <SupportChat page="studio" sessionId={sessionId} role="guest" trigger="icon" />
        <a href="/contact" target="_blank" rel="noreferrer" aria-label="Get help" title="Get help"
          className={ICON_BTN_SM}>
          <HelpCircle size={17} aria-hidden="true" />
        </a>
      </div>
    </header>
  );
}
