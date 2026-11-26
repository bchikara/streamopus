'use client';

import { useEffect, useRef, useState } from 'react';
import { logger } from '@/lib/logger';

/**
 * "Hear yourself": record five seconds from the chosen mic and play them back
 * (Google Meet's "Check your audio and video"; a camera preview says nothing
 * about how you sound). "Test sound": a short chime on the chosen speaker.
 * Both optional, one click, never a step.
 */

const SECONDS = 5;

export function HearYourself({ stream, className }: { stream: MediaStream | null; className: string }) {
  const [phase, setPhase] = useState<'idle' | 'recording' | 'playing'>('idle');
  const [left, setLeft] = useState(SECONDS);
  const audio = useRef<HTMLAudioElement | null>(null);
  const countdown = useRef(0);

  // Leaving the green room mid-check stops the countdown as well as the playback.
  useEffect(() => () => { audio.current?.pause(); window.clearInterval(countdown.current); }, []);

  const start = () => {
    const track = stream?.getAudioTracks()[0];
    if (!track || phase !== 'idle') return;
    try {
      const rec = new MediaRecorder(new MediaStream([track]));
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      rec.onstop = () => {
        const url = URL.createObjectURL(new Blob(chunks, { type: rec.mimeType }));
        const a = new Audio(url);
        audio.current = a;
        a.onended = () => { URL.revokeObjectURL(url); setPhase('idle'); };
        setPhase('playing');
        a.play().catch(() => setPhase('idle'));
      };
      rec.start();
      setPhase('recording');
      setLeft(SECONDS);
      let n = SECONDS;
      // timer-ok: cleared when it reaches 0 and by the unmount cleanup above.
      countdown.current = window.setInterval(() => {
        n -= 1;
        setLeft(n);
        if (n <= 0) { window.clearInterval(countdown.current); rec.stop(); }
      }, 1000);
    } catch (err) {
      logger.warn('[HearYourself] could not record', { error: String(err) });
      setPhase('idle');
    }
  };

  const label = phase === 'recording' ? `Speak now… ${left}` : phase === 'playing' ? 'Playing back' : 'Hear yourself';
  return <button type="button" className={className} onClick={start} disabled={phase !== 'idle' || !stream} aria-live="polite">{label}</button>;
}

export function TestSound({ sinkId, className }: { sinkId: string | null; className: string }) {
  const [playing, setPlaying] = useState(false);
  const play = async () => {
    setPlaying(true);
    try {
      // audio-context-ok: plays on the chosen speaker (setSinkId moves the whole context), then closes.
      const ctx = new AudioContext();
      const withSink = ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
      if (sinkId && withSink.setSinkId) await withSink.setSinkId(sinkId).catch(() => undefined);
      const now = ctx.currentTime;
      [660, 880].forEach((hz, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = hz;
        gain.gain.setValueAtTime(0.0001, now + i * 0.18);
        gain.gain.exponentialRampToValueAtTime(0.25, now + i * 0.18 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.18 + 0.3);
        osc.connect(gain).connect(ctx.destination);
        osc.start(now + i * 0.18);
        osc.stop(now + i * 0.18 + 0.32);
      });
      setTimeout(() => { void ctx.close(); setPlaying(false); }, 700);
    } catch (err) {
      logger.warn('[TestSound] could not play', { error: String(err) });
      setPlaying(false);
    }
  };
  return <button type="button" className={className} onClick={() => void play()} disabled={playing}>Test sound</button>;
}
