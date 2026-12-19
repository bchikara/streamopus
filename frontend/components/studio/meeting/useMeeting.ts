'use client';

import { useCallback, useEffect, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { fetchLiveMeeting, sendNotesOn, sendOptOut, sendPause, sendRememberMe, type LiveMeeting } from '@/lib/meeting/api';
import type { LivePolicy } from '@/lib/meeting/policy';
import { mergeLines, type MeetingLine } from '@/lib/meeting/files';

/**
 * The live meeting as this browser sees it: lines as they are transcribed,
 * paused or not, who opted out, and when it ended (backend
 * services/meetingLive.ts sends `meeting:lines`, `meeting:state`,
 * `meeting:ended` to the studio room). Reloads after a reconnect so lines
 * sent while the socket was down are not missed.
 */

type StatePayload = { sessionId: string } & Omit<LiveMeeting, 'lines'>;

export interface MeetingView {
  loaded: boolean;
  failed: boolean;
  id: string;
  paused: boolean;
  /** False in a plain call until the host turns notes on (mtg-plain-call). */
  notesOn: boolean;
  optedOut: string[];
  /** People who asked not to be kept in anyone's meeting memory. */
  unremembered: string[];
  /** The workspace's meeting rules in this room, for this person (backend utils/meetingPolicy.ts); null until loaded. */
  policy: LivePolicy | null;
  lines: MeetingLine[];
  /** The meeting's id once it ended (the host goes to its page). */
  endedId: string | null;
  setPaused: (paused: boolean) => Promise<boolean>;
  turnOnNotes: () => Promise<boolean>;
  setOptOut: (optOut: boolean) => Promise<boolean>;
  setRemembered: (remember: boolean) => Promise<boolean>;
}

export function useMeeting(sessionId: string, socket: Socket | null): MeetingView {
  const [m, setM] = useState<Omit<LiveMeeting, 'lines'> | null>(null);
  const [lines, setLines] = useState<MeetingLine[]>([]);
  const [failed, setFailed] = useState(false);
  const [endedId, setEndedId] = useState<string | null>(null);
  const [policy, setPolicy] = useState<LivePolicy | null>(null);

  const load = useCallback(async () => {
    const r = await fetchLiveMeeting(sessionId);
    if (!r.ok || !r.body?.meeting) { setFailed(true); return; }
    const { lines: all, ...rest } = r.body.meeting;
    setFailed(false);
    setM(rest);
    if (r.body.policy) setPolicy(r.body.policy);
    setLines((prev) => mergeLines(prev, all));
  }, [sessionId]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!socket) return;
    const onLines = (p: { sessionId: string; lines: MeetingLine[] }) => { if (p.sessionId === sessionId) setLines((prev) => mergeLines(prev, p.lines)); };
    const onState = (p: StatePayload) => { if (p.sessionId === sessionId) setM({ id: p.id, status: p.status, startedAt: p.startedAt, paused: p.paused, notesOn: p.notesOn, optedOut: p.optedOut, unremembered: p.unremembered }); };
    const onEnded = (p: { sessionId: string; meetingId: string }) => { if (p.sessionId === sessionId) setEndedId(p.meetingId); };
    const onConnect = () => { void load(); };
    socket.on('meeting:lines', onLines);
    socket.on('meeting:state', onState);
    socket.on('meeting:ended', onEnded);
    socket.on('connect', onConnect);
    return () => {
      socket.off('meeting:lines', onLines);
      socket.off('meeting:state', onState);
      socket.off('meeting:ended', onEnded);
      socket.off('connect', onConnect);
    };
  }, [socket, sessionId, load]);

  const setPaused = useCallback(async (paused: boolean) => {
    const r = await sendPause(sessionId, paused);
    if (r.ok && r.body?.meeting) setM(r.body.meeting);
    return r.ok;
  }, [sessionId]);

  const turnOnNotes = useCallback(async () => {
    const r = await sendNotesOn(sessionId);
    if (r.ok && r.body?.meeting) setM(r.body.meeting);
    return r.ok;
  }, [sessionId]);

  const setOptOut = useCallback(async (optOut: boolean) => {
    const r = await sendOptOut(sessionId, optOut);
    if (r.ok && r.body?.meeting) setM(r.body.meeting);
    return r.ok;
  }, [sessionId]);

  const setRemembered = useCallback(async (remember: boolean) => {
    const r = await sendRememberMe(sessionId, remember);
    if (r.ok && r.body?.meeting) setM(r.body.meeting);
    return r.ok;
  }, [sessionId]);

  return {
    loaded: m !== null, failed, id: m?.id ?? '', paused: m?.paused ?? false, notesOn: m ? m.notesOn !== false : false, optedOut: m?.optedOut ?? [], unremembered: m?.unremembered ?? [], policy,
    lines, endedId: endedId ?? (m?.status === 'ended' ? m.id : null), setPaused, turnOnNotes, setOptOut, setRemembered,
  };
}
