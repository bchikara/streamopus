'use client';

import { useEffect, useState } from 'react';
import { FileText, Pause, Play } from 'lucide-react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, DIALOG, FOCUS } from '@/components/tape/ui';

/**
 * What a meeting tells everyone about its transcript. Google Meet and Zoom
 * pattern: a one-time notice when you arrive (here a card over the corner,
 * never a blocking modal, with your own choice right on it) and a lasting
 * indicator at the top for as long as the transcript runs. Paused shows to
 * everyone, so nobody wonders whether the side talk is being written down.
 */

export const NOTICE_TEXT = 'Transcribing this meeting — no audio or video is saved';

/** The lasting chip in the top bar. */
export function TranscribingChip({ paused, optedOut }: { paused: boolean; optedOut: boolean }) {
  return (
    <span role="status" data-testid="meeting-chip" className={`inline-flex min-w-0 items-center gap-2 rounded-full border-[1.5px] border-black px-3 py-1 text-[13px] font-medium ${paused ? 'bg-white text-[#4A4E55]' : 'bg-[#C7F000] text-black'}`}>
      {paused ? <Pause size={13} aria-hidden /> : <span className="h-2 w-2 shrink-0 rounded-full bg-black" aria-hidden />}
      <span className="truncate">{paused ? 'Transcription paused by the host — no audio or video is saved' : NOTICE_TEXT}</span>
      {optedOut && <span className="hidden shrink-0 rounded-full bg-black px-2 py-0.5 text-[11px] text-white sm:inline">You are not transcribed</span>}
    </span>
  );
}

/** The host's pause and resume, beside the chip. */
export function PauseTranscript({ paused, onToggle }: { paused: boolean; onToggle: () => void }) {
  return (
    <button type="button" onClick={onToggle} className={`${BTN_SECONDARY} !py-1 !text-[13px]`} aria-pressed={paused}>
      {paused ? <Play size={14} aria-hidden /> : <Pause size={14} aria-hidden />}
      {paused ? 'Resume transcription' : 'Pause transcription'}
    </button>
  );
}

const seenKey = (id: string) => `cue:meeting-notice:${id}`;

/** Shown once per meeting per tab, until "Got it". The opt-out is right here, not hidden in a menu. */
export function JoinNotice({ meetingId, optedOut, onOptOut }: { meetingId: string; optedOut: boolean; onOptOut: (v: boolean) => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!meetingId) return;
    try { setOpen(sessionStorage.getItem(seenKey(meetingId)) !== '1'); } catch { setOpen(true); }
  }, [meetingId]);
  if (!open) return null;
  const close = () => { setOpen(false); try { sessionStorage.setItem(seenKey(meetingId), '1'); } catch { /* shown again next time */ } };
  return (
    <div role="dialog" aria-modal="false" aria-labelledby="meeting-notice-title" data-testid="meeting-join-notice"
      className={`absolute left-1/2 top-3 z-40 w-[min(440px,calc(100%-24px))] -translate-x-1/2 p-5 ${DIALOG}`}>
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-[#C7F000]"><FileText size={17} aria-hidden /></span>
        <div className="min-w-0">
          <p id="meeting-notice-title" className="text-[16px] font-semibold">{NOTICE_TEXT}</p>
          <p className="mt-1 text-[14px] text-[#4A4E55]">
            What people say is written down with their name and kept as text for the host after the meeting. Your microphone sound is used only to write the text and is then deleted.
          </p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={() => { onOptOut(!optedOut); close(); }} className={BTN_SECONDARY}>
          {optedOut ? 'Transcribe me again' : 'Don’t transcribe me'}
        </button>
        <button type="button" onClick={close} className={`${BTN_PRIMARY_SM} ${FOCUS}`}>Got it</button>
      </div>
    </div>
  );
}
