'use client';

import { useEffect, useState } from 'react';

/**
 * Live loudness (0..1) of a stream's audio, for meters on the mic button and on
 * each person's tile. Podcasters ask to "watch levels for you and your guests"
 * and OBS's most-voted ideas are meters (docs/redesign/STUDIO_RESEARCH.md).
 * Local Web Audio only; throttled to ~15 updates a second to stay cheap.
 */
export function useAudioLevel(stream: MediaStream | null | undefined, enabled = true): number {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    const track = stream?.getAudioTracks().find((t) => t.readyState === 'live');
    if (!track || !enabled) { setLevel(0); return; }
    let ctx: AudioContext | null = null;
    let timer = 0;
    try {
      ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.6;
      ctx.createMediaStreamSource(new MediaStream([track])).connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      let smooth = 0;
      timer = window.setInterval(() => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) { const v = (data[i] - 128) / 128; sum += v * v; }
        smooth = smooth * 0.5 + Math.min(1, Math.sqrt(sum / data.length) * 3.2) * 0.5;
        // 5% steps: an unchanged value skips the re-render.
        setLevel(smooth < 0.04 ? 0 : Math.round(smooth * 20) / 20);
      }, 66);
    } catch { /* no Web Audio: the meter stays flat */ }
    return () => { clearInterval(timer); void ctx?.close().catch(() => undefined); };
  }, [stream, enabled]);
  return level;
}
