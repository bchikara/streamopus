'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { listSpeakers, setSpeakerOutput } from '@/lib/media/speaker';

/**
 * The small pieces of room state the guest studio keeps for itself: floating
 * reactions on tiles, the speaker list, and unread chat while the chat panel
 * is closed (Meet and Zoom put a dot on the chat button so a guest never
 * misses the host's "you're on in two minutes").
 */

export type Reaction = { id: string; emoji: string; timestamp: number };
const MAX_REACTIONS = 15;
const REACTION_MS = 21_000;

export function useReactions(socket: Socket | null) {
  const [reactions, setReactions] = useState<Map<string, Reaction[]>>(new Map());
  const timers = useRef(new Set<number>());

  const remove = useCallback((who: string, id: string) => {
    setReactions((prev) => {
      const next = new Map(prev);
      next.set(who, (next.get(who) ?? []).filter((r) => r.id !== id));
      return next;
    });
  }, []);

  useEffect(() => {
    if (!socket) return;
    const live = timers.current;
    const onReaction = (data: { socketId: string; emoji: string }) => {
      const who = data.socketId === socket.id ? 'local' : data.socketId;
      const r = { id: `${Date.now()}-${Math.random()}`, emoji: data.emoji, timestamp: Date.now() };
      setReactions((prev) => {
        const next = new Map(prev);
        const had = next.get(who) ?? [];
        next.set(who, [...(had.length >= MAX_REACTIONS ? had.slice(-(MAX_REACTIONS - 1)) : had), r]);
        return next;
      });
      const t = window.setTimeout(() => { live.delete(t); remove(who, r.id); }, REACTION_MS);
      live.add(t);
    };
    socket.on('participant-reaction', onReaction);
    return () => {
      socket.off('participant-reaction', onReaction);
      live.forEach((t) => window.clearTimeout(t));
      live.clear();
    };
  }, [socket, remove]);

  return { reactions, remove };
}

/** Speakers this browser can switch to; listed again once media runs, when labels exist. */
export function useSpeakers(localStream: MediaStream | null) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selected, setSelected] = useState('default');
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    const load = () => void listSpeakers().then(setDevices);
    load();
    navigator.mediaDevices?.addEventListener('devicechange', load);
    return () => navigator.mediaDevices?.removeEventListener('devicechange', load);
  }, [localStream]);
  const select = useCallback(async (deviceId: string) => {
    setSelected(deviceId);
    await setSpeakerOutput(deviceId);
    setMenuOpen(false);
  }, []);
  return { devices, selected, select, menuOpen, setMenuOpen };
}

/** Messages from others that arrived while the chat panel was closed. */
export function useChatUnread(socket: Socket | null, chatOpen: boolean, myId: string): number {
  const [unread, setUnread] = useState(0);
  const open = useRef(chatOpen);
  open.current = chatOpen;
  useEffect(() => { if (chatOpen) setUnread(0); }, [chatOpen]);
  useEffect(() => {
    if (!socket) return;
    // The room's own lines ("Sam started recording") are already said by the recording notice: not counted as unread.
    const onMessage = (m: { userId?: string; type?: string }) => {
      if (!open.current && m.userId !== myId && m.type !== 'system') setUnread((n) => n + 1);
    };
    socket.on('chat-message-received', onMessage);
    return () => { socket.off('chat-message-received', onMessage); };
  }, [socket, myId]);
  return unread;
}
