'use client';

import { useEffect, useState } from 'react';
import { watchLevel } from '@/lib/audio/levelMeter';

/**
 * Live loudness (0..1) of a stream's audio, for meters on the mic button and on
 * each person's tile. Podcasters ask to "watch levels for you and your guests"
 * and OBS's most-voted ideas are meters (docs/redesign/STUDIO_RESEARCH.md).
 * Read from the page's shared meter (lib/audio/levelMeter.ts, ~15 readings a
 * second); keyed on the audio track, so a new MediaStream wrapper around the
 * same track does not rebuild anything.
 */
export function useAudioLevel(stream: MediaStream | null | undefined, enabled = true): number {
  const [level, setLevel] = useState(0);
  const track = enabled ? stream?.getAudioTracks().find((t) => t.readyState === 'live') ?? null : null;
  useEffect(() => {
    if (!track) { setLevel(0); return; }
    let smooth = 0;
    const stop = watchLevel(track, (rms) => {
      smooth = smooth * 0.5 + Math.min(1, rms * 3.2) * 0.5;
      // 5% steps: an unchanged value skips the re-render.
      setLevel(smooth < 0.04 ? 0 : Math.round(smooth * 20) / 20);
    });
    return () => { stop(); setLevel(0); };
  }, [track]);
  return level;
}
