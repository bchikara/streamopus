'use client';

import { useEffect } from 'react';
import type { Socket } from 'socket.io-client';
import type { Dispatch, SetStateAction } from 'react';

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
  setParticipants: Dispatch<SetStateAction<Map<string, StudioParticipant>>>;
}

/**
 * Subscribes to studio socket events that update the participant map. Participants
 * are keyed by userId (stable across socket reconnects); see types/studio-events.ts
 * for the protocol. Recording-related socket events live in useGuestRecordingTrigger.
 */
export function useStudioParticipantSync({ socket, setParticipants }: UseStudioParticipantSyncOptions): void {
  useEffect(() => {
    if (!socket) return;

    const mergeParticipant = (data: ParticipantDescriptor) => {
      const key = data.userId || data.socketId;
      if (!key) return;
      setParticipants(prev => {
        const next = new Map(prev);
        const existing = next.get(key);
        next.set(key, {
          socketId: data.socketId || existing?.socketId || '',
          userId: data.userId || existing?.userId || key,
          userName: data.userName || existing?.userName || 'Guest',
          role: (data.role as StudioRole) || existing?.role || 'guest',
          stream: existing?.stream ?? null,
          screenStream: existing?.screenStream ?? null,
          isCameraOn: data.isCameraOn ?? existing?.isCameraOn ?? true,
          isMicOn: data.isMicOn ?? existing?.isMicOn ?? true,
          hasRaisedHand: existing?.hasRaisedHand ?? false,
          isScreenSharing: data.isScreenSharing ?? existing?.isScreenSharing ?? false,
          connectionState: existing?.connectionState || 'connecting',
          photo: existing?.photo ?? null,
        });
        return next;
      });
    };

    const updateByUserId = (data: ParticipantMediaStatePayload, patch: Partial<StudioParticipant>) => {
      const key = data.userId || data.socketId;
      if (!key) return;
      setParticipants(prev => {
        const next = new Map(prev);
        const p = next.get(key);
        if (p) next.set(key, { ...p, ...patch });
        return next;
      });
    };

    const onParticipantJoined = (data: ParticipantDescriptor) => mergeParticipant(data);
    const onExistingParticipants = (list: ParticipantDescriptor[]) => list.forEach(mergeParticipant);

    const onCameraChanged = (data: ParticipantMediaStatePayload) =>
      updateByUserId(data, { isCameraOn: data.isCameraOn ?? false });
    const onMicChanged = (data: ParticipantMediaStatePayload) =>
      updateByUserId(data, { isMicOn: data.isMicOn ?? false });
    const onHandRaised = (data: ParticipantMediaStatePayload) =>
      updateByUserId(data, { hasRaisedHand: data.hasRaisedHand ?? false });

    const onScreenShareStarted = (data: ScreenShareStatePayload) => {
      const key = data.userId || data.socketId;
      if (!key) return;
      setParticipants(prev => {
        const next = new Map(prev);
        const p = next.get(key);
        if (p) next.set(key, { ...p, isScreenSharing: true });
        return next;
      });
    };

    const onScreenShareStopped = (data: ScreenShareStatePayload) => {
      const key = data.userId || data.socketId;
      if (!key) return;
      setParticipants(prev => {
        const next = new Map(prev);
        const p = next.get(key);
        if (p) next.set(key, { ...p, isScreenSharing: false, screenStream: null });
        return next;
      });
    };

    // The host changed someone's seat (backend services/roleChange.ts); a producer has no camera.
    const onRoleChanged = (data: { userId?: string; role?: StudioRole }) => {
      if (!data.userId || (data.role !== 'producer' && data.role !== 'guest')) return;
      updateByUserId({ socketId: '', participantId: '', userId: data.userId },data.role === 'producer' ? { role: data.role, isCameraOn: false, isScreenSharing: false } : { role: data.role });
    };

    const onParticipantLeft = (data: ParticipantLeftPayload) => {
      // Only remove on permanent leaves. Temporary disconnects are tracked by the
      // backend grace-period timer; LiveKit shows the participant as reconnecting
      // until they really leave.
      if (!data.isPermanent) return;
      const key = data.userId || data.socketId;
      if (!key) return;
      setParticipants(prev => {
        const next = new Map(prev);
        next.delete(key);
        return next;
      });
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
  }, [socket, setParticipants]);
}
