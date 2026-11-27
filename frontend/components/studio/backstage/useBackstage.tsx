'use client';

import { memo, useCallback, useMemo } from 'react';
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
import { useParticipant } from '@/contexts/studioStores';

const NO_LOOKS: Record<string, SeatLook> = {};
const NO_ORDER: string[] = [];

type Emit = (event: string, payload?: Record<string, unknown>) => void;

interface TileActionsProps {
  userId: string;
  canRun: boolean;
  talkingWithMe: boolean;
  talkBlockedReason?: string;
  emit: Emit;
  askUnmute?: { asked: boolean };
}

/**
 * The hover actions on a guest's stage tile. Reads that guest from the
 * participants store, so the tile actions (and the tile, which gets a stable
 * render function) re-render for this guest's changes only.
 */
const GuestTileActions = memo(function GuestTileActions({ userId, canRun, talkingWithMe, talkBlockedReason, emit, askUnmute }: TileActionsProps) {
  const p = useParticipant(userId);
  if (!canRun || !p || p.role !== 'guest') return null;
  return (
    <StageTileActions
      name={p.userName}
      talkingWithMe={talkingWithMe}
      talkBlockedReason={talkBlockedReason}
      onSendBackstage={() => emit('stage:set', { userId, on: false })}
      onTalk={() => emit('talk:start', { userId })}
      onEndTalk={() => emit('talk:end')}
      micOn={p.isMicOn}
      camOn={p.isCameraOn}
      onMute={(kind) => emit('participant:mute', { userId, kind })}
      onRemove={() => emit('participant:remove', { userId })}
      askUnmute={askUnmute ? { asked: askUnmute.asked, onAsk: () => emit('participant:ask-unmute', { userId }) } : undefined}
      extra={(btn) => <TileControls userId={userId} name={p.userName} btn={btn} onAction={(a) => { const e = actionEvent(a, userId); emit(e.event, e.payload); }} />}
    />
  );
});

/**
 * Everything the studio view needs for backstage, in one place: where I am,
 * who is on stage, who I'm talking with, the stage tile actions, and the
 * device report a guest sends. Rules: docs/BACKSTAGE_RESEARCH.md.
 */
interface StageActionsArgs {
  socket: Socket | null; sessionId: string; canRun: boolean; state: ReturnType<typeof useStageState>;
  me: string; myTalkBy: string | undefined; partnerId: string | null; talkBlocked: string | undefined;
}

/** The stage's socket actions, and the tile actions' render function (stable across participant changes). */
function useStageActions({ socket, sessionId, canRun, state, me, myTalkBy, partnerId, talkBlocked }: StageActionsArgs) {
  const emit = useCallback((event: string, payload: Record<string, unknown> = {}) => socket?.emit(event, { sessionId, ...payload }), [socket, sessionId]);
  // Each guest's actions read that guest themselves (GuestTileActions).
  const renderTileActions = useCallback((userId: string) => (
    <GuestTileActions
      userId={userId}
      canRun={canRun}
      talkingWithMe={partnerId === userId && myTalkBy === me}
      talkBlockedReason={talkBlocked}
      emit={emit}
      askUnmute={state?.guestCan?.unmute === false ? { asked: (state.mayUnmute ?? []).includes(userId) } : undefined}
    />
  ), [canRun, partnerId, myTalkBy, me, talkBlocked, emit, state]);
  const swapSeats = useCallback((a: string, b: string) => emit('stage:swap', { a, b }), [emit]);
  const setLook = useCallback((userId: string, look: SeatLook) => emit('stage:look', { userId, ...look }), [emit]);
  const endTalk = useCallback(() => emit('talk:end'), [emit]);
  return { renderTileActions, swapSeats, setLook, endTalk };
}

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

  const talkBlocked = role === 'host' && isRecording ? 'Your mic is recording. Ask your producer to talk, or stop recording first.' : undefined;
  const { renderTileActions, swapSeats, setLook, endTalk } = useStageActions({ socket, sessionId, canRun, state, me, myTalkBy: myTalk?.by, partnerId, talkBlocked });
  const talkName = partnerId ? nameOf(partnerId) ?? 'someone' : null;
  const talkMine = myTalk?.by === me;
  const talk = useMemo(() => (partnerId && talkName ? { name: talkName, mine: talkMine, userId: partnerId } : null), [partnerId, talkName, talkMine]);

  const stageOrder = state?.order ?? state?.stage ?? NO_ORDER;
  const looks = state?.looks ?? NO_LOOKS;
  const hostId = state?.hostId ?? '';
  const liveScene = state?.scene ?? null;
  const hostName = nameOf(state?.hostId ?? null) ?? 'The host';
  // One object while nothing in it changed, so the studio's memoized parts can take it whole.
  return useMemo(() => ({
    me,
    place,
    onStage,
    /** Stage order from the server (host first), as the stream renders it. */
    stageOrder,
    /** Each person's framing in the stream (Fill or Fit, crop focus). */
    looks,
    swapSeats,
    setLook,
    hostId,
    /** The setup and scene the stream shows (null before stage state arrives). */
    liveScene,
    sessionName: info.name,
    crew: info.crew,
    invitees: info.invitees,
    hostName,
    /** The person I'm in a private talk with, and whether I started it. */
    talk,
    endTalk,
    renderTileActions,
  }), [me, place, onStage, stageOrder, looks, swapSeats, setLook, hostId, liveScene, info.name, info.crew, info.invitees, hostName, talk, endTalk, renderTileActions]);
}

export type Backstage = ReturnType<typeof useBackstage>;
