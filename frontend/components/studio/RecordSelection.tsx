'use client';

import { useEffect, useMemo, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { Mic, Monitor, Video, CircleDot } from 'lucide-react';
import { useParticipants } from '@/contexts/studioStores';
import { useStageState } from '@/lib/studio/stageStore';
import { readSkip, recordedLine, rowSummary, RECORD_SOURCES, SOURCE_WORD, skippedOf, type RecordSource } from '@/lib/recording/recordSelection';
import { FOCUS } from '@/components/tape/ui';

/**
 * Selective recording and mix-minus (rec-selective-mixminus; lib/recording/recordSelection.ts).
 *
 * "What's recorded" sits in Recording options (Riverside's recording settings list each person with what
 * of theirs is captured; Descript and Riverside keep one track per source so leaving one out is a per-source
 * switch, never a whole person). The host decides, also during a take: leaving a source out mid-take removes it
 * from that whole take (the server stamps it, assembly drops it), which the panel says. Each chip is on when that
 * source is recorded; the row says in words what is left out.
 *
 * "What's recorded about you" is the guest's side (Zoom's recording notice names what is captured): one calm
 * line in the studio, only when the host left something of theirs out.
 */

const ICON: Record<RecordSource, typeof Video> = { camera: Video, screen: Monitor, mic: Mic };

function useRecordError(socket: Socket | null): string {
  const [error, setError] = useState('');
  useEffect(() => {
    if (!socket) return;
    const on = (d: { message?: string }) => setError(d.message ?? 'That could not be changed.');
    socket.on('record:error', on);
    return () => { socket.off('record:error', on); };
  }, [socket]);
  return error;
}

interface Props { socket: Socket | null; sessionId: string; isRecording: boolean; meId: string | null; meName: string }

export function WhatIsRecorded({ socket, sessionId, isRecording, meId, meName }: Props) {
  const state = useStageState();
  const everyone = useParticipants();
  const error = useRecordError(socket);
  const isHost = Boolean(state && meId && state.hostId === meId);
  const skip = useMemo(() => (state?.sessionId === sessionId ? readSkip(state.recordSkip) : {}), [state, sessionId]);
  const people = state?.stage ?? [];
  const nameOf = (id: string) => (id === meId ? `${meName} (you)` : everyone.get(id)?.userName || 'Guest');
  const locked = !isHost;
  const toggle = (person: string, source: RecordSource, recorded: boolean) => socket?.emit('record:select', { sessionId, person, source, recorded });
  if (!people.length) return null;
  return (
    <section aria-label="What's recorded" className="mt-4 border-t border-black/10 pt-3" data-testid="record-selection">
      <p className="text-[14px] font-semibold">What&apos;s recorded</p>
      <p className="mb-2 text-[13px] text-[#4A4E55]">Each person&apos;s own tracks. The stream and the finished show still show what is on stage.</p>
      <ul className="space-y-2">
        {people.map((id) => {
          const left = skip[id] ?? [];
          return (
            <li key={id} className="rounded-[12px] border border-[#E3E5E8] bg-white px-3 py-2" data-testid={`record-row-${id}`}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate text-[13px] font-medium">{nameOf(id)}</span>
                <span className="shrink-0 text-[12px] text-[#4A4E55]">{rowSummary(left)}</span>
              </div>
              <div className="mt-1.5 flex gap-1.5" role="group" aria-label={`What of ${nameOf(id)} is recorded`}>
                {RECORD_SOURCES.map((s) => {
                  const on = !left.includes(s);
                  const Icon = ICON[s];
                  return (
                    <button
                      key={s} type="button" aria-pressed={on} disabled={locked} onClick={() => toggle(id, s, !on)}
                      aria-label={`Record ${nameOf(id)}'s ${SOURCE_WORD[s]}`}
                      className={`inline-flex items-center gap-1 rounded-full border-[1.5px] px-2.5 py-1 text-[12px] font-medium disabled:opacity-60 ${FOCUS} ${on ? 'border-black bg-black text-white' : 'border-black/20 bg-white text-[#4A4E55] line-through'}`}
                    >
                      <Icon size={13} aria-hidden="true" /> {SOURCE_WORD[s]}
                    </button>
                  );
                })}
              </div>
            </li>
          );
        })}
      </ul>
      {!isHost && <p className="mt-2 text-[13px] text-[#4A4E55]">Only the host can change what is recorded.</p>}
      {isHost && isRecording && <p className="mt-2 text-[13px] text-[#4A4E55]">Leaving something out now removes it from this whole take, not just from here on. Recording it again starts with the next take.</p>}
      {error && <p role="alert" className="mt-2 text-[13px] font-medium text-[#C42A14]">{error}</p>}
    </section>
  );
}

/** One line for a person about their own recording, shown only when the host left something of theirs out. */
export function RecordedAboutYou({ meId }: { meId: string | null }) {
  const state = useStageState();
  const left = skippedOf(state?.recordSkip, meId);
  if (!meId || !state?.stage.includes(meId) || !left.length) return null;
  return (
    <div className="flex justify-center px-4 pb-2">
    <p role="status" data-testid="recorded-about-you" className="pointer-events-none inline-flex max-w-[min(92vw,520px)] items-center gap-2 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] text-black shadow-[0_2px_0_0_#000]">
      <CircleDot size={14} className="shrink-0 text-[#FF3B1F]" aria-hidden="true" />
      <span className="truncate">{recordedLine(left)}</span>
    </p>
    </div>
  );
}
