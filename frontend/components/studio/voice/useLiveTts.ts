'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { AudioPresets, Track, type LocalTrackPublication, type Room } from 'livekit-client';
import { apiOrigin } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import { holdAudioContext } from '@/lib/audio/sharedAudioContext';
import { TTS_TRACK_NAME } from '@/lib/stage/playback';

/**
 * Live TTS for the host and producers (backend services/liveTts.ts): the line goes to the server, which
 * checks it (blocked words, limits, stock voices only), logs it and answers the audio; this browser then
 * plays it into the show as the room track `media:tts` (the stream renderer takes it like the soundboard,
 * everyone in the studio hears it) and to its own speakers. One line at a time; Stop ends it at once.
 * Pattern: StreamElements / Streamlabs TTS (character cap, cooldown, blocked words), but typed by the
 * crew, never by viewers.
 */

export interface SpokenLine { by: string; voice: string; text: string; at: number }
export type TtsStatus = { kind: 'idle' } | { kind: 'sending' } | { kind: 'playing'; text: string } | { kind: 'error'; message: string; code?: string };

interface Playing { stop: () => void }

async function play(blob: Blob, room: Room, onEnd: () => void): Promise<Playing> {
  const hold = holdAudioContext();
  if (!hold) throw new Error('no-audio');
  const { ctx } = hold;
  const url = URL.createObjectURL(blob);
  const el = new Audio(url);
  const src = ctx.createMediaElementSource(el);
  const out = ctx.createMediaStreamDestination();
  src.connect(out);
  src.connect(ctx.destination);
  await ctx.resume().catch(() => undefined);
  let pub: LocalTrackPublication | null = null;
  let done = false;
  const stop = () => {
    if (done) return;
    done = true;
    el.pause();
    const track = pub?.track;
    if (track) void room.localParticipant.unpublishTrack(track, true).catch(() => undefined);
    out.stream.getTracks().forEach((t) => t.stop());
    src.disconnect();
    URL.revokeObjectURL(url);
    hold.release();
    onEnd();
  };
  el.addEventListener('ended', stop);
  el.addEventListener('error', stop);
  pub = await room.localParticipant.publishTrack(out.stream.getAudioTracks()[0], { name: TTS_TRACK_NAME, source: Track.Source.Unknown, dtx: false, audioPreset: AudioPresets.speech, stopMicTrackOnMute: false });
  // A short pause so the stream renderer has subscribed before the first word.
  await new Promise((r) => setTimeout(r, 600));
  if (!done) await el.play();
  return { stop };
}

export function useLiveTts(socket: Socket | null, sessionId: string, getRoom: () => Room | null) {
  const [status, setStatus] = useState<TtsStatus>({ kind: 'idle' });
  const [log, setLog] = useState<SpokenLine[]>([]);
  const playing = useRef<Playing | null>(null);

  useEffect(() => {
    if (!socket) return;
    const onSpoken = (d: SpokenLine & { sessionId?: string }) => {
      if (d?.sessionId !== sessionId) return;
      setLog((cur) => [{ by: d.by, voice: d.voice, text: d.text, at: d.at }, ...cur].slice(0, 20));
    };
    socket.on('tts:spoken', onSpoken);
    return () => { socket.off('tts:spoken', onSpoken); };
  }, [socket, sessionId]);
  useEffect(() => () => playing.current?.stop(), []);

  const stop = useCallback(() => { playing.current?.stop(); playing.current = null; setStatus({ kind: 'idle' }); }, []);

  const send = useCallback(async (text: string, voiceId: string): Promise<boolean> => {
    const room = getRoom();
    if (!room) { setStatus({ kind: 'error', message: 'You are not connected to the studio yet.' }); return false; }
    setStatus({ kind: 'sending' });
    let res: Response;
    try {
      res = await fetch(`${apiOrigin()}/api/live-tts/${encodeURIComponent(sessionId)}`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, voiceId }) });
    } catch {
      setStatus({ kind: 'error', message: 'Cue could not be reached. Try again.' });
      return false;
    }
    if (!res.ok) {
      const b = (await res.json().catch(() => ({}))) as { message?: string; code?: string };
      setStatus({ kind: 'error', message: b.message || 'The line could not be read. Try again.', code: b.code });
      return false;
    }
    try {
      playing.current?.stop();
      setStatus({ kind: 'playing', text });
      playing.current = await play(await res.blob(), room, () => { playing.current = null; setStatus((s) => (s.kind === 'playing' ? { kind: 'idle' } : s)); });
      return true;
    } catch (err) {
      logger.warn('[live-tts] the line could not be played into the show', { error: String(err) });
      setStatus({ kind: 'error', message: 'The line was made but could not be played. Try again.' });
      return false;
    }
  }, [getRoom, sessionId]);

  return { status, send, stop, log };
}
