'use client';

import { useCallback, useEffect, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { admitPeople, changeRoom, denyPerson, readRoom, recordMeeting, type Knocker, type MeetingRoomState } from '@/lib/meeting/large/roomApi';

/**
 * The meeting room's switches (lock, waiting room, recording) and, for the
 * host and co-hosts, who is waiting. Read once, then kept current by the
 * server's pushes (`meeting-room` to everyone, `meeting-lobby` to the crew);
 * read again after a reconnect so nothing sent meanwhile is missed.
 */

const START: MeetingRoomState = { sessionId: '', locked: false, waitingRoom: false, recording: false, pageSize: 25, topSpeakers: 5 };

export interface MeetingRoomView {
  room: MeetingRoomState;
  waiting: Knocker[];
  setLocked: (on: boolean) => Promise<string | null>;
  setWaitingRoom: (on: boolean) => Promise<string | null>;
  setAskToJoin: (on: boolean) => Promise<string | null>;
  admit: (userIds: string[] | 'all') => Promise<string | null>;
  /** One person, or 'all' (Deny all: clears the waiting room). */
  deny: (userId: string | 'all') => Promise<string | null>;
  record: (on: boolean) => Promise<string | null>;
}

const failure = (r: { ok: boolean; body: { message?: string } | null }): string | null => (r.ok ? null : r.body?.message ?? 'That did not go through. Try again.');

export function useMeetingRoom(sessionId: string, socket: Socket | null): MeetingRoomView {
  const [room, setRoom] = useState<MeetingRoomState>({ ...START, sessionId });
  const [waiting, setWaiting] = useState<Knocker[]>([]);

  const load = useCallback(async () => {
    const r = await readRoom(sessionId);
    if (r.body?.room) setRoom(r.body.room);
    if (r.body?.waiting) setWaiting(r.body.waiting);
  }, [sessionId]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!socket) return;
    const onRoom = (s: MeetingRoomState) => { if (s?.sessionId === sessionId) setRoom(s); };
    const onLobby = (e: { sessionId: string; waiting: Knocker[] }) => { if (e?.sessionId === sessionId) setWaiting(e.waiting ?? []); };
    const onConnect = () => { void load(); };
    socket.on('meeting-room', onRoom);
    socket.on('meeting-lobby', onLobby);
    socket.on('connect', onConnect);
    return () => { socket.off('meeting-room', onRoom); socket.off('meeting-lobby', onLobby); socket.off('connect', onConnect); };
  }, [socket, sessionId, load]);

  const setLocked = useCallback(async (on: boolean) => {
    const r = await changeRoom(sessionId, { locked: on });
    if (r.body?.room) setRoom(r.body.room);
    return failure(r);
  }, [sessionId]);
  const setWaitingRoom = useCallback(async (on: boolean) => {
    const r = await changeRoom(sessionId, { waitingRoom: on });
    if (r.body?.room) setRoom(r.body.room);
    return failure(r);
  }, [sessionId]);
  const setAskToJoin = useCallback(async (on: boolean) => {
    const r = await changeRoom(sessionId, { askToJoin: on });
    if (r.body?.room) setRoom(r.body.room);
    return failure(r);
  }, [sessionId]);
  const admit = useCallback(async (ids: string[] | 'all') => {
    const r = await admitPeople(sessionId, ids === 'all' ? { all: true } : { userIds: ids });
    if (r.ok && r.body?.admitted) { const gone = new Set(r.body.admitted); setWaiting((w) => w.filter((k) => !gone.has(k.userId))); }
    return failure(r);
  }, [sessionId]);
  const deny = useCallback(async (userId: string | 'all') => {
    const r = await denyPerson(sessionId, userId === 'all' ? { all: true } : { userId });
    if (r.ok) setWaiting((w) => (userId === 'all' ? [] : w.filter((k) => k.userId !== userId)));
    return failure(r);
  }, [sessionId]);
  const record = useCallback(async (on: boolean) => {
    const r = await recordMeeting(sessionId, on);
    if (r.ok) setRoom((cur) => ({ ...cur, recording: on }));
    return failure(r);
  }, [sessionId]);

  return { room, waiting, setLocked, setWaitingRoom, setAskToJoin, admit, deny, record };
}
