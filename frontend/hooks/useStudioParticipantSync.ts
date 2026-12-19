'use client';

import { useEffect } from 'react';
import type { Socket } from 'socket.io-client';
import type { KeyedStore } from '@/lib/studio/keyedStore';
import { keyOf, mergeAll, mergeDescriptor } from '@/lib/studio/participantMerge';

import type {
  ParticipantDescriptor,
  ParticipantLeftPayload,
  ParticipantMediaStatePayload,
  ScreenShareStatePayload,
  StudioRole,
} from '@/types/studio-events';
import type { StudioParticipant } from '@/contexts/ResilientStudioContext';

interface UseStudioParticipantSyncOptions {
  socket: Socket | null;
  /** The participants store (contexts/studioStores.ts): one entry changes without copying the room. */
  store: KeyedStore<StudioParticipant>;
}

/**
 * Subscribes to studio socket events that update the participant map. Participants
 * are keyed by userId (stable across socket reconnects); see types/studio-events.ts
 * for the protocol. Recording-related socket events live in useGuestRecordingTrigger.
 *
 * Large meetings (docs/LARGE_MEETINGS.md section 6): a mute, camera, hand or share
 * change writes one entry (KeyedStore.setKey), never a copy of the whole room, and
 * the joiner's list of everyone is one change (lib/studio/participantMerge.ts mergeAll),
 * not one copy per person.
 */
export function useStudioParticipantSync({ socket, store }: UseStudioParticipantSyncOptions): void {
  useEffect(() => {
    if (!socket) return;

    const mergeParticipant = (data: ParticipantDescriptor) => {
      const key = keyOf(data);
      if (key) store.setKey(key, mergeDescriptor(store.get(key), data, key) as StudioParticipant);
    };

    const updateByUserId = (data: { userId?: string; socketId?: string }, patch: Partial<StudioParticipant>) => {
      const key = keyOf(data);
      const p = key ? store.get(key) : undefined;
      if (p) store.setKey(key, { ...p, ...patch });
    };

    const onParticipantJoined = (data: ParticipantDescriptor) => mergeParticipant(data);
    const onExistingParticipants = (list: ParticipantDescriptor[]) => {
      if (Array.isArray(list)) store.update((cur) => mergeAll(cur as ReadonlyMap<string, StudioParticipant>, list) as ReadonlyMap<string, StudioParticipant>);
    };

    const onCameraChanged = (data: ParticipantMediaStatePayload) =>
      updateByUserId(data, { isCameraOn: data.isCameraOn ?? false });
    const onMicChanged = (data: ParticipantMediaStatePayload) =>
      updateByUserId(data, { isMicOn: data.isMicOn ?? false });
    const onHandRaised = (data: ParticipantMediaStatePayload) =>
      updateByUserId(data, { hasRaisedHand: data.hasRaisedHand ?? false });
    const onScreenShareStarted = (data: ScreenShareStatePayload) => updateByUserId(data, { isScreenSharing: true });
    const onScreenShareStopped = (data: ScreenShareStatePayload) => updateByUserId(data, { isScreenSharing: false, screenStream: null });

    // The host changed someone's seat (backend services/roleChange.ts); a producer has no camera.
    const onRoleChanged = (data: { userId?: string; role?: StudioRole }) => {
      if (!data.userId || (data.role !== 'producer' && data.role !== 'guest')) return;
      updateByUserId({ userId: data.userId }, data.role === 'producer' ? { role: data.role, isCameraOn: false, isScreenSharing: false } : { role: data.role });
    };

    const onParticipantLeft = (data: ParticipantLeftPayload) => {
      // Only remove on permanent leaves. Temporary disconnects are tracked by the
      // backend grace-period timer; LiveKit shows the participant as reconnecting
      // until they really leave.
      if (!data.isPermanent) return;
      const key = keyOf(data);
      if (key) store.setKey(key, undefined);
    };

    socket.on('participant-joined', onParticipantJoined);
    socket.on('existing-participants', onExistingParticipants);
    socket.on('participant-left', onParticipantLeft);
    socket.on('participant-role', onRoleChanged);
    socket.on('participant-camera-changed', onCameraChanged);
    socket.on('participant-mic-changed', onMicChanged);
    socket.on('participant-raise-hand-changed', onHandRaised);
    socket.on('participant-screen-share-started', onScreenShareStarted);
    socket.on('participant-screen-share-stopped', onScreenShareStopped);

    return () => {
      socket.off('participant-joined', onParticipantJoined);
      socket.off('existing-participants', onExistingParticipants);
      socket.off('participant-left', onParticipantLeft);
      socket.off('participant-role', onRoleChanged);
      socket.off('participant-camera-changed', onCameraChanged);
      socket.off('participant-mic-changed', onMicChanged);
      socket.off('participant-raise-hand-changed', onHandRaised);
      socket.off('participant-screen-share-started', onScreenShareStarted);
      socket.off('participant-screen-share-stopped', onScreenShareStopped);
    };
  }, [socket, store]);
}
