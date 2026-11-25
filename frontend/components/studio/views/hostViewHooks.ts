'use client';

import { useCallback, useEffect, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { listSpeakers, setSpeakerOutput } from '@/lib/media/speaker';

/** Emoji reactions per tile (keyed by socket id, 'local' for me), each gone after 21 s. */
export type ReactionMap = Map<string, Array<{ id: string; emoji: string; timestamp: number }>>;

const MAX_REACTIONS_PER_PARTICIPANT = 15;
const REACTION_MS = 21000;

export function useStudioReactions(socket: Socket | null) {
  const [reactions, setReactions] = useState<ReactionMap>(new Map());

  const remove = useCallback((participantId: string, reactionId: string) => {
    setReactions((prev) => {
      const updated = new Map(prev);
      updated.set(participantId, (updated.get(participantId) || []).filter((r) => r.id !== reactionId));
      return updated;
    });
  }, []);

  useEffect(() => {
    if (!socket) return;
    const onReaction = (data: { socketId: string; emoji: string }) => {
      const participantId = data.socketId === socket.id ? 'local' : data.socketId;
      const reaction = { id: `${Date.now()}-${Math.random()}`, emoji: data.emoji, timestamp: Date.now() };
      setReactions((prev) => {
        const updated = new Map(prev);
        const existing = updated.get(participantId) || [];
        const kept = existing.length >= MAX_REACTIONS_PER_PARTICIPANT ? existing.slice(-(MAX_REACTIONS_PER_PARTICIPANT - 1)) : existing;
        updated.set(participantId, [...kept, reaction]);
        return updated;
      });
      setTimeout(() => remove(participantId, reaction.id), REACTION_MS);
    };
    socket.on('participant-reaction', onReaction);
    return () => { socket.off('participant-reaction', onReaction); };
  }, [socket, remove]);

  return { reactions, remove };
}

/** Speakers this browser can switch to; listed again once media is running, when labels and ids exist. */
export function useSpeakerChoice(localStream: MediaStream | null) {
  const [open, setOpen] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selected, setSelected] = useState<string>('default');

  useEffect(() => {
    const load = () => void listSpeakers().then(setDevices);
    load();
    navigator.mediaDevices.addEventListener('devicechange', load);
    return () => navigator.mediaDevices.removeEventListener('devicechange', load);
  }, [localStream]);

  const select = async (deviceId: string) => {
    setSelected(deviceId);
    // Voices play from <audio> elements; this covers those and any that mount later.
    await setSpeakerOutput(deviceId);
    setOpen(false);
  };

  return { open, setOpen, devices, selected, select };
}
