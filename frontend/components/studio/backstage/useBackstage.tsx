'use client';

import { useCallback, useMemo } from 'react';
import type { Socket } from 'socket.io-client';
import type { StudioParticipant } from '@/contexts/ResilientStudioContext';
import { resolveUserId } from '@/lib/auth/user';
import { placeOf, type Place, type SeatLook } from '@/lib/studio/routing';
import { useStageState } from '@/lib/studio/stageStore';
import { useSessionInfo } from '@/hooks/useSessionInfo';
import { useBackstageStatusReport } from '@/hooks/useBackstageStatusReport';
import { useUploadStatusReport } from '@/hooks/useUploadStatusReport';
import { useOnStageAnnouncement } from './GuestBackstage';
import { StageTileActions } from './StageTileActions';
import { TileControls } from '@/components/studio/attendee/PersonControls';
import { actionEvent } from '@/lib/studio/attendeeControls';

/**
 * Everything the studio view needs for backstage, in one place: where I am,
 * who is on stage, who I'm talking with, the stage tile actions, and the
 * device report a guest sends. Rules: docs/BACKSTAGE_RESEARCH.md.
 */
export function useBackstage(o: {
  sessionId: string;
  socket: Socket | null;
  role: 'host' | 'producer' | 'guest';
  user: { id?: string; _id?: string } | null;
  participants: Map<string, StudioParticipant>;
  isRecording: boolean;
  localStream: MediaStream | null;
  localMicStream: MediaStream | null;
  isCameraOn: boolean;
  isMicOn: boolean;
}) {
  const { sessionId, socket, role, user, participants, isRecording } = o;
  const canRun = role !== 'guest';
  const info = useSessionInfo(sessionId, canRun);
  const state = useStageState();
  const me = resolveUserId(user) ?? '';

  const place: Place | null = state && me ? placeOf(state, me) : role === 'host' ? 'stage' : null;
  const onStage = useMemo(() => {
    const ids = new Set(state?.stage ?? []);
    return new Map(Array.from(participants.entries()).filter(([, p]) => ids.has(p.userId)));
  }, [participants, state]);

  const myTalk = state?.talks.find((t) => t.by === me || t.with === me);
  const partnerId = myTalk ? (myTalk.by === me ? myTalk.with : myTalk.by) : null;
  const nameOf = useCallback((id: string | null) => (id ? participants.get(id)?.userName ?? 'someone' : null), [participants]);

  useBackstageStatusReport({
    socket, sessionId, enabled: role === 'guest',
    micStream: o.localMicStream, camStream: o.localStream, micOn: o.isMicOn, camOn: o.isCameraOn,
  });
  // Everyone who records (host and guests) tells the control room how their upload is going; producers record nothing.
  useUploadStatusReport(socket, sessionId, role !== 'producer');
  useOnStageAnnouncement(role === 'guest' ? place : null);

  const emit = useCallback((event: string, payload: Record<string, unknown> = {}) => socket?.emit(event, { sessionId, ...payload }), [socket, sessionId]);
  const talkBlocked = role === 'host' && isRecording ? 'Your mic is recording. Ask your producer to talk, or stop recording first.' : undefined;

  const renderTileActions = useCallback((userId: string) => {
    const p = participants.get(userId);
    if (!canRun || !p || p.role !== 'guest') return null;
    return (
      <StageTileActions
        name={p.userName}
        talkingWithMe={partnerId === userId && myTalk?.by === me}
        talkBlockedReason={talkBlocked}
        onSendBackstage={() => emit('stage:set', { userId, on: false })}
        onTalk={() => emit('talk:start', { userId })}
        onEndTalk={() => emit('talk:end')}
        micOn={p.isMicOn}
        camOn={p.isCameraOn}
        onMute={(kind) => emit('participant:mute', { userId, kind })}
        onRemove={() => emit('participant:remove', { userId })}
        askUnmute={state?.guestCan?.unmute === false ? { asked: (state.mayUnmute ?? []).includes(userId), onAsk: () => emit('participant:ask-unmute', { userId }) } : undefined}
        extra={(btn) => <TileControls userId={userId} name={p.userName} btn={btn} onAction={(a) => { const e = actionEvent(a, userId); emit(e.event, e.payload); }} />}
      />
    );
  }, [participants, canRun, partnerId, myTalk, me, talkBlocked, emit, state]);

  return {
    me,
    place,
    onStage,
    /** Stage order from the server (host first), as the stream renders it. */
    stageOrder: state?.order ?? state?.stage ?? [],
    /** Each person's framing in the stream (Fill or Fit, crop focus). */
    looks: state?.looks ?? {},
    swapSeats: (a: string, b: string) => emit('stage:swap', { a, b }),
    setLook: (userId: string, look: SeatLook) => emit('stage:look', { userId, ...look }),
    hostId: state?.hostId ?? '',
    /** The setup and scene the stream shows (null before stage state arrives). */
    liveScene: state?.scene ?? null,
    sessionName: info.name,
    crew: info.crew,
    invitees: info.invitees,
    hostName: nameOf(state?.hostId ?? null) ?? 'The host',
    /** The person I'm in a private talk with, and whether I started it. */
    talk: partnerId ? { name: nameOf(partnerId) ?? 'someone', mine: myTalk?.by === me, userId: partnerId } : null,
    endTalk: () => emit('talk:end'),
    renderTileActions,
  };
}
