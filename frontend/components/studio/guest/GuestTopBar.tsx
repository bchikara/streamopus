'use client';

import { HelpCircle } from 'lucide-react';
import { Wordmark } from '@/components/tape/SiteChrome';
import { CHIP, FOCUS } from '@/components/tape/ui';
import { useRecording } from '@/contexts/RecordingContext';
import { useCaptureHealth } from '@/hooks/useCaptureHealth';
import { useLiveStatus } from '@/hooks/useLiveStatus';
import { useAudioOnly } from '@/lib/studio/recordingModeStore';

/**
 * The guest's top line. Riverside's guest view and Zoom's participant view
 * answer "am I being recorded?" in one fixed place at the top, and StreamYard
 * gives guests a plain LIVE badge; nothing here is a control the guest cannot
 * use (no Go live, no Invite). The wordmark is not a link: one stray click
 * must not drop a guest out of a live show (the Leave button asks first).
 */

function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** One status, worded for the guest: recorded or not, and their own take saving afterwards. */
function RecordingStatus({ recording, durationMs }: { recording: boolean; durationMs: number }) {
  const health = useCaptureHealth();
  const { uploadStats } = useRecording();
  const audioOnly = useAudioOnly();
  if (recording && health.state === 'stalled') {
    return <span role="alert" className="inline-flex items-center gap-2 rounded-full border-[1.5px] border-black bg-[#FF3B1F] px-3 py-1 text-[13px] font-semibold text-white">Not capturing · {audioOnly ? 'check your mic' : 'check your camera and mic'}</span>;
  }
  if (recording) {
    return (
      <span role="status" aria-live="polite" className="inline-flex items-center gap-2 rounded-full border-[1.5px] border-black bg-[#FF3B1F] px-3 py-1 text-[13px] font-semibold text-white tabular-nums">
        <span className="h-2 w-2 animate-pulse rounded-full bg-white" aria-hidden="true" />
        <span className="sm:hidden">Rec</span>
        <span className="hidden sm:inline">{audioOnly ? 'Your mic is being recorded' : 'You are being recorded'}</span>
        {durationMs > 0 && <span className="font-medium text-white/85">{clock(durationMs)}</span>}
      </span>
    );
  }
  if (uploadStats.uploading > 0) {
    const pct = uploadStats.totalSize ? Math.min(99, Math.round((uploadStats.uploadedSize / uploadStats.totalSize) * 100)) : 0;
    return <span role="status" className="text-[14px] text-[#4A4E55] tabular-nums">Saving your recording · {pct}% · keep this tab open</span>;
  }
  if (uploadStats.failed > 0) return <span role="alert" className="text-[14px] font-medium text-[#C42A14]">Part of your recording did not save. Keep this tab open.</span>;
  return (
    <span role="status" className={`hidden items-center gap-1.5 sm:inline-flex ${CHIP}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-black/30" aria-hidden="true" /> Not recording
    </span>
  );
}

interface GuestTopBarProps {
  sessionId: string;
  title: string;
  recording: boolean;
  durationMs: number;
}

export function GuestTopBar({ sessionId, title, recording, durationMs }: GuestTopBarProps) {
  const live = useLiveStatus(sessionId, true);
  const audioOnly = useAudioOnly();
  return (
    <header className="relative z-20 grid grid-cols-[1fr_auto_1fr] items-center gap-4 px-5 py-3 sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <Wordmark className="!text-[20px] shrink-0" />
        <span className="text-black/25" aria-hidden="true">/</span>
        <span className="truncate text-[15px] text-[#4A4E55]" title={title}>{title}</span>
        {audioOnly && (
          <span role="status" title="Only sound is recorded. Cameras are for seeing each other." className="shrink-0 rounded-full border-[1.5px] border-black bg-white px-2.5 py-0.5 text-[12px] font-semibold">
            Audio only<span className="hidden font-normal text-[#4A4E55] lg:inline"> · cameras not recorded</span>
          </span>
        )}
      </div>

      <div className="flex justify-center"><RecordingStatus recording={recording} durationMs={durationMs} /></div>

      <div className="flex items-center justify-end gap-2">
        {live.live && (
          <span role="status" className="inline-flex items-center gap-2 rounded-full border-[1.5px] border-black bg-[#FF3B1F] px-3 py-1 text-[13px] font-semibold text-white">
            <span className="h-2 w-2 animate-pulse rounded-full bg-white" aria-hidden="true" /> Live
          </span>
        )}
        <a href="/contact" target="_blank" rel="noreferrer" aria-label="Get help" title="Get help"
          className={`grid h-9 w-9 place-items-center rounded-full border-[1.5px] border-black bg-white text-black hover:bg-[#F6F7F8] ${FOCUS}`}>
          <HelpCircle size={17} aria-hidden="true" />
        </a>
      </div>
    </header>
  );
}
