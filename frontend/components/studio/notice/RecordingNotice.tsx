'use client';

import { useEffect, useReducer, useRef } from 'react';
import { X } from 'lucide-react';
import { FOCUS, ICON_BTN_SM } from '@/components/tape/ui';
import {
  NOTICE_IDLE, PRIVACY_HREF, noticeStep, noticeText, stoppedText,
  type Capture, type NoticeInput, type NoticeState,
} from '@/lib/studio/recordingNotice';

/**
 * "You're being recorded", for everyone. Microsoft Teams pattern: one banner
 * across the top of the room, not a modal, that stays until the person closes
 * it (X or Escape) and carries a privacy link; anyone arriving while it runs
 * sees it on arrival; the top bar's red indicator stays for as long as it
 * runs. Google Meet's short "Recording stopped" line ends it. Zoom's blocking
 * consent dialog is rejected: recording is routine, the call must not stop.
 * Words per role and state: lib/studio/recordingNotice.ts.
 */

const STOPPED_MS = 4000;

export interface RecordingNoticeState { state: NoticeState; dismiss: () => void; showing: boolean }

/** Follows what the session captures (from the server's state) and keeps the banner's own life. */
export function useRecordingNotice(capture: readonly Capture[]): RecordingNoticeState {
  const [state, send] = useReducer(noticeStep, NOTICE_IDLE);
  const key = [...capture].sort().join('+');
  const latest = useRef(capture);
  latest.current = capture;
  useEffect(() => { send({ type: 'capture', capture: latest.current }); }, [key]);
  useEffect(() => {
    if (state.phase !== 'stopped') return;
    const t = window.setTimeout(() => send({ type: 'expire' }), STOPPED_MS);
    return () => window.clearTimeout(t);
  }, [state.phase]);
  return { state, dismiss: () => send({ type: 'dismiss' }), showing: state.phase !== null };
}

/**
 * Where the banner sits: over the top of the stage (phones: below the panel tabs) for someone in
 * the recording; at the bottom of the stage for someone who is not (backstage, a producer off
 * stage), so the "You're backstage" card at the top stays readable; or in the page's flow (watch page).
 */
const PLACE = {
  stage: 'absolute left-1/2 top-3 z-30 w-[min(540px,calc(100%-24px))] -translate-x-1/2 max-sm:top-[60px]',
  low: 'absolute bottom-3 left-1/2 z-30 w-[min(540px,calc(100%-24px))] -translate-x-1/2',
  inline: 'relative w-full',
} as const;
const offStage = (who: Omit<NoticeInput, 'capture'>) => who.kind === 'show' && (who.place === 'backstage' || who.place === 'control' || who.role === 'producer');

interface Props {
  notice: RecordingNoticeState;
  who: Omit<NoticeInput, 'capture'>;
  place?: 'stage' | 'inline';
  /** Another notice already holds the slot (the consent prompt says the same thing). */
  hidden?: boolean;
}

export function RecordingNotice({ notice, who, place: asked = 'stage', hidden = false }: Props) {
  const { state, dismiss } = notice;
  if (hidden || state.phase === null) return null;
  const place = asked === 'stage' && offStage(who) ? 'low' : asked;
  if (state.phase === 'stopped') {
    return (
      <div role="status" aria-live="polite" data-testid="recording-stopped-notice"
        className={`${place === 'inline' ? 'w-max' : `pointer-events-none absolute left-1/2 z-30 w-max max-w-[calc(100%-24px)] -translate-x-1/2 ${place === 'low' ? 'bottom-3' : 'top-3 max-sm:top-[60px]'}`} flex items-center gap-2 rounded-full border-2 border-black bg-white px-4 py-2 text-[14px] font-semibold shadow-[0_3px_0_0_#000]`}>
        <span className="h-2.5 w-2.5 shrink-0 rounded-[2px] bg-black" aria-hidden="true" />{stoppedText(state.was)}
      </div>
    );
  }
  const text = noticeText({ ...who, capture: state.capture });
  if (!text) return null;
  return (
    <div role="status" aria-live={text.recorded ? 'assertive' : 'polite'} data-testid="recording-notice"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); dismiss(); } }}
      className={`${PLACE[place]} flex items-start gap-3 rounded-[20px] border-2 border-black bg-white py-3 pl-4 pr-2 shadow-[0_4px_0_0_#000] motion-safe:animate-[cue-appear_200ms_ease-out]`}>
      <span className="mt-1.5 h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-[#FF3B1F]" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-semibold leading-snug text-black max-sm:text-[14px]">{text.title}</p>
        <p className="mt-0.5 text-[14px] leading-snug text-[#4A4E55] max-sm:text-[13px]">
          {text.body}{' '}
          <a href={PRIVACY_HREF} target="_blank" rel="noopener noreferrer" className={`whitespace-nowrap text-black underline underline-offset-2 ${FOCUS}`}>Learn more</a>
        </p>
      </div>
      <button type="button" onClick={dismiss} aria-label="Close the recording notice" title="Close" className={`${ICON_BTN_SM} !h-8 !w-8`}>
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
