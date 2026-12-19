'use client';

import { useCallback, useMemo } from 'react';
import type { Socket } from 'socket.io-client';
import { useStudioActions } from '@/contexts/studioStores';
import { useStageState } from '@/lib/studio/stageStore';
import type { StudioParticipant } from '@/contexts/studioTypes';
import { useMeetingMedia } from './useMeetingMedia';
import { useMeetingRoom } from './useMeetingRoom';
import type { Person } from './MeetingGallery';
import type { RoomActions, RowPerson } from './HostControls';

/**
 * Everything the large meeting room reads, in one place: the people (you
 * first), the hand queue and spotlight from the stage state, the room's
 * switches, what is shown and received, and the host's controls as socket
 * events (each checked on the server against the caller's role in this
 * session: socket/handlers/attendeeHandlers.ts, moderationHandlers.ts).
 */

export interface LargeRoomInput {
  sessionId: string;
  socket: Socket | null;
  me: { id: string; name: string; stream: MediaStream | null; cameraOn: boolean; micOn: boolean; role: 'host' | 'producer' | 'guest' };
  participants: Map<string, StudioParticipant>;
  localScreen: MediaStream | null;
  notify: (message: string) => void;
}

function usePeople(i: LargeRoomInput) {
  const { participants, me } = i;
  const people = useMemo<RowPerson[]>(() => [
    { id: me.id, name: me.name, role: me.role, micOn: me.micOn, cameraOn: me.cameraOn },
    ...[...participants.values()].filter((p) => p.userId && p.userId !== me.id).map((p) => ({ id: p.userId, name: p.userName || 'Guest', role: p.role, micOn: p.isMicOn, cameraOn: p.isCameraOn })),
  ], [participants, me.id, me.name, me.role, me.micOn, me.cameraOn]);
  const ids = useMemo(() => people.map((p) => p.id), [people]);
  const person = useCallback((id: string): Person | null => {
    if (id === me.id) return { id, name: me.name, stream: me.stream, cameraOn: me.cameraOn, micOn: me.micOn };
    const p = participants.get(id);
    return p ? { id, name: p.userName || 'Guest', stream: p.stream, photo: p.photo, cameraOn: p.isCameraOn, micOn: p.isMicOn } : null;
  }, [participants, me.id, me.name, me.stream, me.cameraOn, me.micOn]);
  return { people, ids, person };
}

function useActions(sessionId: string, socket: Socket | null, notify: (m: string) => void): RoomActions {
  return useMemo(() => {
    const emit = (event: string, body: Record<string, unknown> = {}) => socket?.emit(event, { sessionId, ...body });
    return {
      muteAll: () => { emit('participants:mute-all'); notify('Everyone else is muted.'); },
      videoOffAll: () => { emit('participants:video-off-all'); notify('Everyone else’s video is off.'); },
      mute: (userId) => emit('participant:mute', { userId, kind: 'mic' }),
      askUnmute: (userId) => { emit('participant:ask-unmute', { userId }); notify('Asked them to unmute.'); },
      videoOff: (userId) => emit('participant:mute', { userId, kind: 'camera' }),
      remove: (userId) => emit('participant:remove', { userId }),
      spotlight: (userId) => emit('spotlight:set', { userId }),
      lowerHand: (userId) => emit('hand:lower', { userId }),
      notify,
    };
  }, [sessionId, socket, notify]);
}

export function useLargeRoom(i: LargeRoomInput) {
  const { getRoom } = useStudioActions();
  const stage = useStageState();
  const room = useMeetingRoom(i.sessionId, i.socket);
  const { people, ids, person } = usePeople(i);
  const present = useMemo(() => new Set(ids), [ids]);
  const hands = useMemo(() => (stage?.hands ?? []).map((h) => h.userId).filter((id) => present.has(id)), [stage?.hands, present]);
  const spotlight = stage?.spotlight ?? null;
  const media = useMeetingMedia({ getRoom, ids, me: i.me.id, hands, spotlight, pageSize: room.room.pageSize, topSpeakers: room.room.topSpeakers });
  const actions = useActions(i.sessionId, i.socket, i.notify);
  const handOf = useCallback((id: string) => { const n = hands.indexOf(id); return n < 0 ? null : n + 1; }, [hands]);
  const screenStream = media.screen ? (i.participants.get(media.screen)?.screenStream ?? null) : null;
  const screenName = media.screen ? (i.participants.get(media.screen)?.userName ?? 'Someone') : '';
  const nameOfSocket = useCallback((key: string) => {
    if (key === 'local') return 'You';
    for (const p of i.participants.values()) if (p.socketId === key) return p.userName || 'Guest';
    return 'Someone';
  }, [i.participants]);
  return { room, people, person, media, actions, hands, spotlight, handOf, screenStream, screenName, nameOfSocket };
}
