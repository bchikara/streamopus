'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { startCapture } from '@/lib/meeting/recorder';
import { readLiveTranscript, sendLiveChunk, setLiveTranscript, highlightLine } from '@/lib/studio/liveTranscriptApi';
import { mergeLive, type LiveLine, type LiveState } from '@/lib/studio/liveTranscriptView';

/**
 * The studio's live transcript (backend services/liveTranscript/). Two parts:
 * `useLiveTranscriptCapture` runs in everyone's studio and sends this
 * person's own mic while the crew has it on and they are being recorded
 * (no UI: guests see nothing new); `useLiveTranscript` is the crew's panel
 * state (lines, highlights, on/off), fed by REST and the crew-room socket.
 */

type Payload = { sessionId?: unknown } & Record<string, unknown>;

/** Whether the crew turned the live transcript on, for everyone in the room. */
export function useLiveOn(socket: Socket | null, sessionId: string): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let alive = true;
    void readLiveTranscript(sessionId).then((r) => { if (alive && r) setOn(r.on); });
    return () => { alive = false; };
  }, [sessionId]);
  useEffect(() => {
    if (!socket) return;
    const onState = (p: Payload) => { if (p?.sessionId === sessionId) setOn(Boolean(p.on)); };
    socket.on('live-transcript:state', onState);
    return () => { socket.off('live-transcript:state', onState); };
  }, [socket, sessionId]);
  return on;
}

/** Sends this browser's mic while the transcript is on, a take records with this person in it, and their mic is on. */
export function useLiveTranscriptCapture(socket: Socket | null, sessionId: string, stream: MediaStream | null, micOn: boolean, recorded: boolean): void {
  const on = useLiveOn(socket, sessionId);
  const track = stream?.getAudioTracks()[0] ?? null;
  const trackId = track?.id ?? '';
  const active = on && recorded && micOn && Boolean(track);
  useEffect(() => {
    if (!active || !track || track.readyState === 'ended') return;
    // Busy or down: the sender backs off by itself; nothing is shown here (the crew's panel says it).
    return startCapture(sessionId, track, () => undefined, sendLiveChunk);
    // The track is identified by its id; a new device gives a new id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, active, trackId]);
}

export interface LiveTranscript {
  loaded: boolean;
  on: boolean;
  state: LiveState;
  lines: LiveLine[];
  highlights: Record<string, string>;
  notice: string | null;
  setOn: (on: boolean) => Promise<void>;
  toggleHighlight: (lineId: string) => Promise<void>;
}

/** The crew's view. `recording` re-reads at each take start and stop (a new take starts a new transcript). */
export function useLiveTranscript(socket: Socket | null, sessionId: string, recording: boolean): LiveTranscript {
  const [data, setData] = useState<{ loaded: boolean; on: boolean; state: LiveState; takeId: string | null; lines: LiveLine[]; highlights: Record<string, string> }>(
    { loaded: false, on: false, state: 'off', takeId: null, lines: [], highlights: {} });
  const [notice, setNotice] = useState<string | null>(null);
  const takeRef = useRef<string | null>(null);
  const load = useCallback(async () => {
    const r = await readLiveTranscript(sessionId);
    if (!r) { setNotice('The live transcript could not be loaded. It keeps trying.'); return; }
    takeRef.current = r.takeId ?? null;
    setNotice(null);
    setData({ loaded: true, on: r.on, state: r.state ?? 'off', takeId: r.takeId ?? null, lines: r.lines ?? [], highlights: r.highlights ?? {} });
  }, [sessionId]);
  useEffect(() => { void load(); }, [load, recording]);
  useEffect(() => {
    if (!socket) return;
    const mine = (p: Payload) => p?.sessionId === sessionId;
    const onLines = (p: Payload) => {
      if (!mine(p) || (takeRef.current && p.takeId !== takeRef.current)) return;
      const incoming = Array.isArray(p.lines) ? (p.lines as LiveLine[]) : [];
      // Lines arriving means the take is being transcribed, even if the last read came a moment before the take began.
      if (!takeRef.current && typeof p.takeId === 'string') takeRef.current = p.takeId;
      setData((d) => ({ ...d, state: 'ok', takeId: takeRef.current, lines: mergeLive(d.lines, incoming) }));
    };
    const onHighlight = (p: Payload) => {
      if (!mine(p) || typeof p.lineId !== 'string') return;
      const lineId = p.lineId;
      setData((d) => {
        const next = { ...d.highlights };
        if (p.on) next[lineId] = String(p.markerId); else delete next[lineId];
        return { ...d, highlights: next };
      });
    };
    const onState = (p: Payload) => { if (mine(p)) void load(); };
    socket.on('live-transcript:lines', onLines);
    socket.on('live-transcript:highlight', onHighlight);
    socket.on('live-transcript:state', onState);
    socket.on('connect', load);
    return () => {
      socket.off('live-transcript:lines', onLines);
      socket.off('live-transcript:highlight', onHighlight);
      socket.off('live-transcript:state', onState);
      socket.off('connect', load);
    };
  }, [socket, sessionId, load]);

  const setOn = useCallback(async (on: boolean) => {
    const r = await setLiveTranscript(sessionId, on);
    if (!r.ok) { setNotice(r.message || 'That did not change. Try again.'); return; }
    await load();
  }, [sessionId, load]);
  const toggleHighlight = useCallback(async (lineId: string) => {
    const was = Boolean(data.highlights[lineId]);
    setData((d) => {
      const next = { ...d.highlights };
      if (was) delete next[lineId]; else next[lineId] = 'pending';
      return { ...d, highlights: next };
    });
    const r = await highlightLine(sessionId, lineId, !was);
    if (!r.ok) { setNotice(r.message || 'That highlight was not saved. Try again.'); await load(); }
  }, [sessionId, data.highlights, load]);
  return { loaded: data.loaded, on: data.on, state: data.state, lines: data.lines, highlights: data.highlights, notice, setOn, toggleHighlight };
}
