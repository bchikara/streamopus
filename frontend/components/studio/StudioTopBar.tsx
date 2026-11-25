'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { HelpCircle, MoreHorizontal, Radio, Settings } from 'lucide-react';

import { Wordmark } from '@/components/tape/SiteChrome';
import { useRecording } from '@/contexts/RecordingContext';
import { useCaptureHealth } from '@/hooks/useCaptureHealth';
import { useLiveStatus } from '@/hooks/useLiveStatus';
import { useAudioOnly } from '@/lib/studio/recordingModeStore';

/**
 * The studio's top line (docs/redesign/STUDIO_RESEARCH.md). Users' top
 * complaint about studio apps is status that lies ("the UI told me, for the
 * full session, that it was recording"; "showing that I am live, but there was
 * no livestream"), so the status here comes from what is really happening:
 * the recorder's captured chunks (useCaptureHealth), the uploads, and the
 * streams the server is actually sending (useLiveStatus). Same wordmark as home.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const OUTLINE = `rounded-full border-[1.5px] border-black bg-white px-4 py-2 text-[14px] font-medium text-black transition-colors hover:bg-[#F6F7F8] ${FOCUS}`;
const LIME = `rounded-full border-[1.5px] border-black bg-[#C7F000] px-4 py-2 text-[14px] font-semibold text-black shadow-[0_2px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[2px] active:shadow-none ${FOCUS}`;

function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

function StatusLine({ roomRecording, durationMs }: { roomRecording: boolean; durationMs: number }) {
  const health = useCaptureHealth();
  const { uploadStats } = useRecording();
  const audioOnly = useAudioOnly();
  const [savedAt, setSavedAt] = useState(0);
  const wasSaving = useRef(false);
  const saving = !roomRecording && uploadStats.uploading > 0;

  useEffect(() => {
    if (wasSaving.current && !saving && uploadStats.failed === 0) setSavedAt(Date.now());
    wasSaving.current = saving;
  }, [saving, uploadStats.failed]);
  const [, tick] = useState(0);
  useEffect(() => { if (!savedAt) return; const t = setTimeout(() => tick((n) => n + 1), 6000); return () => clearTimeout(t); }, [savedAt]);

  if (roomRecording && health.state === 'stalled') {
    return <span role="alert" className="inline-flex items-center gap-2 rounded-full border-[1.5px] border-black bg-[#FF3B1F] px-3 py-1 text-[13px] font-semibold text-white">Not capturing · {audioOnly ? 'check your mic' : 'check your camera and mic'}</span>;
  }
  if (roomRecording) {
    return (
      <span role="status" className="inline-flex items-center gap-2 text-[14px] font-medium tabular-nums">
        <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#FF3B1F]" aria-hidden="true" />
        {health.state === 'starting' ? 'Starting to record…' : `Recording ${audioOnly ? 'audio ' : ''}${clock(durationMs)}`}
      </span>
    );
  }
  if (saving) {
    const pct = uploadStats.totalSize ? Math.min(99, Math.round((uploadStats.uploadedSize / uploadStats.totalSize) * 100)) : 0;
    return <span role="status" className="text-[14px] text-[#4A4E55] tabular-nums">Saving your recording · {pct}% · keep this tab open</span>;
  }
  if (uploadStats.failed > 0) return <span role="alert" className="text-[14px] font-medium text-[#C42A14]">Part of your recording did not save</span>;
  if (savedAt && Date.now() - savedAt < 6000) return <span role="status" className="text-[14px] font-medium">Recording saved</span>;
  return null;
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
    <span role="status" className={`hidden items-center gap-1.5 rounded-full border-[1.5px] px-3 py-1.5 text-[13px] font-medium tabular-nums sm:inline-flex ${long ? 'border-black bg-[#FFE7A3]' : 'border-[#C9CDD2] bg-white'}`}>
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
  recordingDurationMs: number;
  onSettings: () => void;
  onInvite: () => void;
  onLiveStream: () => void;
  /** The on-air scene's name when it is a holding scene (Starting soon, BRB). */
  holdingScene?: string;
}

export function StudioTopBar(p: StudioTopBarProps) {
  const live = useLiveStatus(p.sessionId, p.canRun);
  const audioOnly = useAudioOnly();
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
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

        <div className="flex shrink-0 justify-center empty:hidden max-sm:order-last max-sm:basis-full max-sm:justify-start"><StatusLine roomRecording={p.roomRecording} durationMs={p.recordingDurationMs} /></div>

        <div className="flex flex-1 items-center justify-end gap-2 max-sm:flex-none">
          {live.live && p.holdingScene && <HoldingReminder key={p.holdingScene} scene={p.holdingScene} />}
          {live.live ? (
            <button type="button" onClick={p.onLiveStream} className={`inline-flex items-center gap-2 rounded-full border-[1.5px] border-black px-3 py-1.5 text-[13px] font-semibold max-sm:min-h-11 ${live.failing ? 'bg-[#FFB020]' : 'bg-[#FF3B1F] text-white'} ${FOCUS}`}>
              <span className="h-2 w-2 animate-pulse rounded-full bg-current" aria-hidden="true" />
              {live.failing ? <>Live<span className="max-sm:hidden"> · {live.failing} of {live.destinations} failing</span><span className="sm:hidden"> · failing</span></> : <>Live<span className="max-sm:hidden"> · {live.destinations} {live.destinations === 1 ? 'destination' : 'destinations'}</span></>}
            </button>
          ) : p.isHost && (
            <button type="button" onClick={p.onLiveStream} aria-label="Go live" className={`inline-flex items-center gap-2 max-sm:min-h-11 ${OUTLINE}`}><Radio size={15} /><span className="max-sm:hidden">Go live</span></button>
          )}
          <div ref={menuRef} className="relative">
            <button type="button" aria-label="More" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)} className={`grid h-9 w-9 place-items-center rounded-full border-[1.5px] border-black bg-white hover:bg-[#F6F7F8] max-sm:h-11 max-sm:w-11 ${FOCUS}`}>
              <MoreHorizontal size={17} />
            </button>
            {menu && (
              <div role="menu" className="absolute right-0 top-full z-50 mt-2 w-52 overflow-hidden rounded-[16px] border-2 border-black bg-white py-1 shadow-[0_4px_0_0_#000]">
                <button role="menuitem" type="button" onClick={() => { setMenu(false); p.onSettings(); }} className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-[14px] hover:bg-[#F6F7F8]"><Settings size={16} /> Settings</button>
                <a role="menuitem" href="/contact" target="_blank" rel="noreferrer" className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-[14px] hover:bg-[#F6F7F8]"><HelpCircle size={16} /> Get help</a>
              </div>
            )}
          </div>
          {p.canRun && <button type="button" onClick={p.onInvite} className={`max-sm:min-h-11 ${LIME}`}>Invite</button>}
        </div>
      </header>

      {live.dropped && (
        <div role="alert" className="relative z-20 mx-5 flex max-sm:mx-3 flex-wrap items-center gap-3 rounded-[16px] border-2 border-black bg-[#FF3B1F] px-4 py-2.5 text-[14px] font-medium text-white sm:mx-6">
          <span className="flex-1">Your stream stopped. Viewers are no longer seeing the show.</span>
          {p.isHost && <button type="button" onClick={() => { live.dismiss(); p.onLiveStream(); }} className="rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-semibold text-black">Go live again</button>}
          <button type="button" onClick={live.dismiss} className="rounded-full px-2 py-1 text-[13px] underline">Dismiss</button>
        </div>
      )}
    </>
  );
}
