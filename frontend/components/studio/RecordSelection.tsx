'use client';

import { useEffect, useMemo, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { Mic, Monitor, Video, CircleDot } from 'lucide-react';
import { useParticipants, useStudioState } from '@/contexts/studioStores';
import type { StudioParticipant } from '@/contexts/studioTypes';
import { useStageState } from '@/lib/studio/stageStore';
import { useAudioOnly } from '@/lib/studio/recordingModeStore';
import { liveSources, readSkip, recordedLine, recordRow, SOURCE_LABEL, SOURCE_WORD, skippedOf, type LiveMedia, type RecordSource } from '@/lib/recording/recordSelection';
import { CHIP_ROW, TOGGLE_CHIP } from '@/components/tape/ui';
import { PanelBoundary } from '@/components/studio/PanelBoundary';

/**
 * Selective recording and mix-minus (rec-selective-mixminus; lib/recording/recordSelection.ts).
 *
 * "What's recorded" sits in Recording options (Riverside's recording settings list each person with what
 * of theirs is captured; Descript and Riverside keep one track per source so leaving one out is a per-source
 * switch, never a whole person). The host decides, also during a take: leaving a source out mid-take removes it
 * from that whole take (the server stamps it, assembly drops it), which the panel says. Each chip is on when that
 * source is recorded; the row says in words what is left out.
 *
 * Each row lists only what that person is really sending now (Zoom's and Meet's people panels show a person's
 * actual mic and camera state, never every possible device): a camera chip while the camera is on, a screen chip
 * only while sharing, the mic while its track exists; what is off is said in words ("Camera off"). A source the
 * host left out keeps its struck chip so it can be taken back. The chips wrap so a narrow card never overflows.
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

/** True when any of these streams carries a live audio track; anything that is not a MediaStream counts as none. */
function hasAudio(...streams: unknown[]): boolean {
  return streams.some((m) => {
    if (!m || typeof (m as MediaStream).getAudioTracks !== 'function') return false;
    return (m as MediaStream).getAudioTracks().some((t) => t?.readyState === 'live');
  });
}

/** What someone else is sending, as LiveKit reports it; null while they are not in the room. */
const theirMedia = (p: StudioParticipant | undefined): LiveMedia | null => (p ? { cameraOn: Boolean(p.isCameraOn), sharing: Boolean(p.isScreenSharing), hasMic: Boolean(p.isMicOn) || hasAudio(p.mediaStream, p.stream) } : null);

/** This browser's own live sources, from the few fields that matter (no new object per studio update). */
function useOwnSources(audioOnly: boolean): RecordSource[] {
  const s = useStudioState();
  const hasMic = Boolean(s.isMicOn) || hasAudio(s.localMicStream, s.localStream);
  const cameraOn = Boolean(s.isCameraOn);
  const sharing = Boolean(s.isScreenSharing);
  return useMemo(() => liveSources({ cameraOn, sharing, hasMic }, audioOnly), [cameraOn, sharing, hasMic, audioOnly]);
}

/** Live sources of each person on stage: own media for this browser, LiveKit for everyone else. Derived, never stored. */
function useStageSources(people: readonly string[], everyone: ReadonlyMap<string, StudioParticipant | undefined>, meId: string | null, audioOnly: boolean): Record<string, RecordSource[]> {
  const own = useOwnSources(audioOnly);
  return useMemo(() => {
    const out: Record<string, RecordSource[]> = {};
    for (const id of people) out[id] = id === meId ? own : liveSources(theirMedia(everyone.get(id)), audioOnly);
    return out;
  }, [people, everyone, meId, own, audioOnly]);
}

interface Props { socket: Socket | null; sessionId: string; isRecording: boolean; meId: string | null; meName: string }

/** A fault in this card hides it and never reaches the studio (PanelBoundary: the call and the take go on). */
export function WhatIsRecorded(props: Props) {
  return <PanelBoundary panel="whats-recorded" open={false}><WhatIsRecordedCard {...props} /></PanelBoundary>;
}

function WhatIsRecordedCard({ socket, sessionId, isRecording, meId, meName }: Props) {
  const state = useStageState();
  const everyone = useParticipants();
  const audioOnly = useAudioOnly();
  const error = useRecordError(socket);
  const isHost = Boolean(state && meId && state.hostId === meId);
  const skip = useMemo(() => (state?.sessionId === sessionId ? readSkip(state.recordSkip) : {}), [state, sessionId]);
  const stage = state?.stage;
  const people = useMemo(() => (Array.isArray(stage) ? stage : []), [stage]);
  const sources = useStageSources(people, everyone, meId, audioOnly);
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
          const live = sources[id] ?? [];
          const row = recordRow(live, left, audioOnly);
          return (
            <li key={id} className="rounded-[12px] border border-[#E3E5E8] bg-white px-3 py-2" data-testid={`record-row-${id}`}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate text-[13px] font-medium">{nameOf(id)}</span>
                <span className="shrink-0 text-[12px] text-[#4A4E55]" data-testid="record-row-summary">{row.summary}</span>
              </div>
              {row.chips.length > 0 && <div className={`mt-1.5 ${CHIP_ROW}`} role="group" aria-label={`What of ${nameOf(id)} is recorded`} data-testid="record-row-chips">
                {row.chips.map((s) => {
                  const on = !left.includes(s);
                  const Icon = ICON[s];
                  return (
                    <button
                      key={s} type="button" aria-pressed={on} disabled={locked} onClick={() => toggle(id, s, !on)}
                      aria-label={`Record ${nameOf(id)}'s ${SOURCE_WORD[s]}`}
                      className={TOGGLE_CHIP}
                    >
                      <Icon size={13} aria-hidden="true" /> {SOURCE_LABEL[s]}
                    </button>
                  );
                })}
              </div>}
              {row.off.length > 0 && <p className="mt-1 text-[12px] text-[#4A4E55]" data-testid="record-row-off">{row.off.join(' · ')}</p>}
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
  return <PanelBoundary panel="recorded-about-you" open={false}><RecordedAboutYouLine meId={meId} /></PanelBoundary>;
}

function RecordedAboutYouLine({ meId }: { meId: string | null }) {
  const state = useStageState();
  const audioOnly = useAudioOnly();
  const live = useOwnSources(audioOnly);
  const left = skippedOf(state?.recordSkip, meId);
  if (!meId || !Array.isArray(state?.stage) || !state.stage.includes(meId) || !left.length) return null;
  return (
    <div className="flex justify-center px-4 pb-2">
    <p role="status" data-testid="recorded-about-you" className="pointer-events-none inline-flex max-w-[min(92vw,520px)] items-center gap-2 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] text-black shadow-[0_2px_0_0_#000]">
      <CircleDot size={14} className="shrink-0 text-[#FF3B1F]" aria-hidden="true" />
      <span className="truncate">{recordedLine(left, live)}</span>
    </p>
    </div>
  );
}
