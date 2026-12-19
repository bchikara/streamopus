import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';
import type { Socket } from 'socket.io-client';
import type { LiveKitManager } from '@/lib/streaming/LiveKitManager';
import { canHear, canSee, type NextScene, type StageState, type Talkback } from '@/lib/studio/routing';
import { stageStore, type GuestStatus } from '@/lib/studio/stageStore';
import { parseReport } from '@/lib/recording/uploadProgress';
import { inBreakout, subscribeRoomTarget } from '@/lib/streaming/roomSwitch';
import { meetingPolicy } from '@/lib/meeting/large/meetingPolicy';
import { receivePatch, receiveState, type Held, type StagePatchMessage } from '@/lib/studio/stagePatch';

/**
 * Keeps this client's LiveKit subscriptions in line with the backstage rules.
 * Listens for the server's stage state and guests' device reports, and
 * re-applies the receive policy whenever the stage changes.
 */
export function useStageRouting(options: {
  socket: Socket | null;
  managerRef: MutableRefObject<LiveKitManager | null>;
  myIdRef: MutableRefObject<{ userId: string } | null>;
  sessionIdRef: MutableRefObject<string | null>;
  onError: (message: string) => void;
}): () => void {
  const { socket, managerRef, myIdRef, sessionIdRef, onError } = options;

  const apply = useCallback(() => {
    const manager = managerRef.current;
    const me = myIdRef.current?.userId;
    if (!manager || !me) return;
    const state = stageStore.get().state;
    // A large meeting decides by what is on screen and who speaks (lib/meeting/large/plan.ts), not by a stage,
    // in its breakout rooms too: a room is the same paged gallery with the latest voices.
    const meeting = meetingPolicy.get();
    if (meeting) { manager.setSubscriptionPolicy(meeting); return; }
    // In a studio's breakout room there is no stage: everyone in the room hears and sees everyone.
    if (inBreakout(sessionIdRef.current)) { manager.setSubscriptionPolicy(() => true); return; }
    const current = state && state.sessionId === sessionIdRef.current ? state : null;
    manager.setSubscriptionPolicy((id, kind) => (current ? (kind === 'audio' ? canHear(current, me, id) : canSee(current, me, id)) : false));
  }, [managerRef, myIdRef, sessionIdRef]);

  useEffect(() => stageStore.subscribe(apply), [apply]);
  useEffect(() => subscribeRoomTarget(apply), [apply]);
  useEffect(() => meetingPolicy.subscribe(apply), [apply]);

  // A meeting's stage state arrives numbered, then as small changes (lib/studio/stagePatch.ts).
  const held = useRef<Held<StageState> | null>(null);
  const asked = useRef(false);

  useEffect(() => {
    if (!socket) return;
    const onState = (raw: StageState) => {
      const h = receiveState(raw);
      held.current = h;
      asked.current = false;
      stageStore.setState(h.state);
    };
    const onPatch = (msg: StagePatchMessage) => {
      if (!msg || msg.sessionId !== sessionIdRef.current) return;
      const r = receivePatch(held.current, msg);
      if ('refetch' in r) {
        // Not the copy this patch applies to: ask once for the whole state; patches meanwhile wait for it.
        if (!asked.current) { asked.current = true; socket.emit('stage:get', { sessionId: msg.sessionId }); }
        return;
      }
      held.current = r.held;
      stageStore.setState(r.held.state);
    };
    const onStatus = ({ userId, status, at }: { userId: string; status: Omit<GuestStatus, 'at'>; at: number }) => stageStore.setStatus(userId, { ...status, at });
    const onUpload = ({ userId, report, at }: { userId: string; report: unknown; at: number }) => {
      const parsed = parseReport(report);
      if (parsed && typeof userId === 'string') stageStore.setUpload(userId, { ...parsed, at: typeof at === 'number' ? at : Date.now() });
    };
    const onStageError = ({ message }: { message: string }) => onError(message);
    const onTalkback = ({ sessionId, talkback }: { sessionId: string; talkback: Talkback[] }) => stageStore.setTalkback(sessionId, talkback);
    const onNext = ({ sessionId, next }: { sessionId: string; next: NextScene | null }) => stageStore.setNext(sessionId, next ?? null);
    socket.on('stage-state', onState);
    socket.on('stage-patch', onPatch);
    socket.on('next-scene', onNext);
    socket.on('talkback-state', onTalkback);
    socket.on('backstage-status', onStatus);
    socket.on('upload-status', onUpload);
    socket.on('stage-error', onStageError);
    return () => {
      socket.off('stage-state', onState);
      socket.off('stage-patch', onPatch);
      socket.off('talkback-state', onTalkback);
      socket.off('next-scene', onNext);
      socket.off('backstage-status', onStatus);
      socket.off('upload-status', onUpload);
      socket.off('stage-error', onStageError);
    };
  }, [socket, onError, sessionIdRef]);

  return apply;
}
