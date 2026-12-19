'use client';

import { useEffect, useState } from 'react';
import { FileText, Pause, Play, Sparkles } from 'lucide-react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, DIALOG, FOCUS } from '@/components/tape/ui';
import { chipText, selfLine, type LivePolicy } from '@/lib/meeting/policy';

/**
 * What a meeting tells everyone about its transcript. Google Meet and Zoom
 * pattern: a one-time notice when you arrive (here a card over the corner,
 * never a blocking modal, with your own choice right on it) and a lasting
 * indicator at the top for as long as the transcript runs. Paused shows to
 * everyone, so nobody wonders whether the side talk is being written down.
 *
 * The workspace's meeting rules (tracker mtg-admin-privacy) are told the way
 * Otter and Fathom announce themselves in a call: the card lists what is on
 * (assistant, memory, AI, how long it is kept, no page for guests) in plain
 * lines, each person's own choices sit right on it ("Don't transcribe me",
 * "Don't remember what I say"), and the chip carries an "Assistant on" pill
 * for as long as anyone may ask it.
 */

/**
 * Turn on notes in a plain call (mtg-plain-call, docs/proposals/mtg-plain-call.md). Google Meet's
 * "Take notes for me", Zoom's AI Companion and Teams' transcription all start off and are turned on by
 * the host from the call's top bar; everyone is then told. Same here: one click for the host or a
 * producer, no confirm dialog (it is not destructive), and the server tells the whole room (the join
 * card opens for everyone, the chip appears, a chat line says who did it). Never shown to guests.
 */
export function TurnOnNotes({ onTurnOn }: { onTurnOn: () => Promise<boolean> }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const press = () => {
    setBusy(true); setFailed(false);
    void onTurnOn().then((ok) => { setBusy(false); if (!ok) setFailed(true); });
  };
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" onClick={press} disabled={busy} className={`${BTN_SECONDARY} !py-1 !text-[13px]`} data-testid="meeting-notes-on">
        <FileText size={14} aria-hidden />
        {busy ? 'Turning on notes' : 'Turn on notes'}
      </button>
      {failed && <span role="status" className="text-[13px] text-[#C42A14]">Could not turn on notes. Try again.</span>}
    </span>
  );
}

export const NOTICE_TEXT = 'Transcribing this meeting — no audio or video is saved';

/** The lasting chip in the top bar, with the assistant's pill while anyone may ask it. */
/** `recording`: the host is recording the meeting (live-large-meetings), so "no audio or video is saved" no longer holds and the chip says so in red. */
export function TranscribingChip({ paused, optedOut, policy, assistantOn, recording = false }: { paused: boolean; optedOut: boolean; policy: LivePolicy | null; assistantOn: boolean; recording?: boolean }) {
  const off = paused || (policy !== null && !policy.transcribe);
  const self = selfLine({ optedOut, live: policy });
  const look = recording ? 'border-[#FF3B1F] bg-white text-[#C42A14]' : off ? 'bg-white text-[#4A4E55]' : 'bg-[#C7F000] text-black';
  return (
    <span role="status" data-testid="meeting-chip" className={`inline-flex min-w-0 items-center gap-2 rounded-full border-[1.5px] border-black px-3 py-1 text-[13px] font-medium ${look}`}>
      {recording ? <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[#FF3B1F]" aria-hidden /> : off ? <Pause size={13} aria-hidden /> : <span className="h-2 w-2 shrink-0 rounded-full bg-black" aria-hidden />}
      <span className="truncate">{recording ? 'Recording this meeting (the speaker and shared screen)' : chipText({ paused, live: policy })}</span>
      {self && <span className="hidden shrink-0 rounded-full bg-black px-2 py-0.5 text-[11px] text-white sm:inline">{self}</span>}
      {assistantOn && <span className="inline-flex shrink-0 items-center gap-1 rounded-full border-[1.5px] border-black bg-white px-2 py-0.5 text-[11px] text-black" data-testid="meeting-chip-assistant"><Sparkles size={11} aria-hidden />Assistant on</span>}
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

interface NoticeProps {
  meetingId: string; optedOut: boolean; onOptOut: (v: boolean) => void;
  policy: LivePolicy | null; unremembered: boolean; onRemember: (remember: boolean) => void;
  /** Told whether the card is up, so the recording notice waits its turn in the same slot (one card at a time). */
  onOpenChange?: (open: boolean) => void;
}

/** Shown once per meeting per tab, until "Got it". The opt-outs are right here, not hidden in a menu. */
export function JoinNotice({ meetingId, optedOut, onOptOut, policy, unremembered, onRemember, onOpenChange }: NoticeProps) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!meetingId) return;
    try { setOpen(sessionStorage.getItem(seenKey(meetingId)) !== '1'); } catch { setOpen(true); }
  }, [meetingId]);
  useEffect(() => { onOpenChange?.(open); }, [open, onOpenChange]);
  if (!open) return null;
  const close = () => { setOpen(false); try { sessionStorage.setItem(seenKey(meetingId), '1'); } catch { /* shown again next time */ } };
  return (
    <div role="dialog" aria-modal="false" aria-labelledby="meeting-notice-title" data-testid="meeting-join-notice"
      className={`absolute left-1/2 top-3 z-40 w-[min(440px,calc(100%-24px))] -translate-x-1/2 p-5 ${DIALOG}`}>
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-[#C7F000]"><FileText size={17} aria-hidden /></span>
        <div className="min-w-0">
          <p id="meeting-notice-title" className="text-[16px] font-semibold">{chipText({ paused: false, live: policy })}</p>
          <p className="mt-1 text-[14px] text-[#4A4E55]">
            What people say is written down with their name and kept as text for the host after the meeting. Your microphone sound is used only to write the text and is then deleted.
          </p>
          {policy && policy.notice.length > 0 && (
            <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[14px] text-[#4A4E55]" data-testid="meeting-notice-policy">
              {policy.notice.map((l) => <li key={l}>{l}</li>)}
            </ul>
          )}
        </div>
      </div>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {policy?.memory && (
          <button type="button" onClick={() => { onRemember(unremembered); }} className={BTN_SECONDARY} aria-pressed={unremembered} data-testid="meeting-notice-remember">
            {unremembered ? 'Remember what I say again' : 'Don’t remember what I say'}
          </button>
        )}
        {(!policy || policy.you.transcribed) && (
          <button type="button" onClick={() => { onOptOut(!optedOut); close(); }} className={BTN_SECONDARY}>
            {optedOut ? 'Transcribe me again' : 'Don’t transcribe me'}
          </button>
        )}
        <button type="button" onClick={close} className={`${BTN_PRIMARY_SM} ${FOCUS}`}>Got it</button>
      </div>
    </div>
  );
}
