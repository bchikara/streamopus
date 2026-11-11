'use client';

import { useEffect, useState } from 'react';

/** Live audio level (0 to 1) of a stream, for the mixer's meters. Honest: no stream, no level. */
export function useLevel(stream: MediaStream | null): number | null {
  const [level, setLevel] = useState<number | null>(null);
  useEffect(() => {
    if (!stream || stream.getAudioTracks().length === 0) { setLevel(null); return; }
    const ctx = new AudioContext();
    // Browsers start audio suspended until the page is used; resume on the next press.
    const wake = () => void ctx.resume();
    void ctx.resume();
    window.addEventListener('pointerdown', wake);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    let raf = 0;
    const tick = () => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      const db = 20 * Math.log10(Math.sqrt(sum / buf.length) || 1e-8);
      setLevel(Math.max(0, Math.min(1, (db + 60) / 60)));
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => { cancelAnimationFrame(raf); window.removeEventListener('pointerdown', wake); void ctx.close(); };
  }, [stream]);
  return level;
}
