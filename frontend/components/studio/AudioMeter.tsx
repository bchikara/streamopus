'use client';

import React, { useEffect, useRef, useState } from 'react';

/**
 * Segmented level meter with real peak semantics.
 *
 * The previous version colored segments by their *position* in the bar, so the
 * top segments were always red whenever the level merely reached them — it
 * couldn't distinguish "loud" from "clipping". This version:
 *
 *  - colors by the live level against real thresholds, not by index
 *  - holds the peak marker so a transient is visible instead of missed
 *  - latches a clip indication long enough to read and act on
 *
 * `level` is 0-100 (linear, as the mixer supplies it).
 */

const SEGMENTS = 20;
const HOT_AT = 78;   // approaching clip — back the gain off
const CLIP_AT = 96;  // effectively at full scale
const PEAK_HOLD_MS = 900;
const CLIP_LATCH_MS = 1500;

interface AudioMeterProps {
  level: number;
  /** Muted/inactive input: render the track without implying signal. */
  inactive?: boolean;
  className?: string;
}

export default function AudioMeter({ level, inactive = false, className = '' }: AudioMeterProps) {
  const value = inactive ? 0 : Math.max(0, Math.min(100, level));

  const [peak, setPeak] = useState(0);
  const [clipped, setClipped] = useState(false);
  const peakTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Peak-hold: rise instantly, decay only after the hold window.
  useEffect(() => {
    if (value > peak) {
      setPeak(value);
      if (peakTimer.current) clearTimeout(peakTimer.current);
      peakTimer.current = setTimeout(() => setPeak(0), PEAK_HOLD_MS);
    }
  }, [value, peak]);

  // Clip latch: once we touch full scale, say so for long enough to be seen.
  useEffect(() => {
    if (value >= CLIP_AT) {
      setClipped(true);
      if (clipTimer.current) clearTimeout(clipTimer.current);
      clipTimer.current = setTimeout(() => setClipped(false), CLIP_LATCH_MS);
    }
  }, [value]);

  useEffect(() => () => {
    if (peakTimer.current) clearTimeout(peakTimer.current);
    if (clipTimer.current) clearTimeout(clipTimer.current);
  }, []);

  useEffect(() => {
    if (inactive) {
      setPeak(0);
      setClipped(false);
    }
  }, [inactive]);

  const activeSegments = Math.ceil((value / 100) * SEGMENTS);
  const peakSegment = peak > 0 ? Math.ceil((peak / 100) * SEGMENTS) : -1;

  // One color for the whole lit run, chosen by the actual level.
  const runColor = clipped || value >= CLIP_AT
    ? 'bg-cue-danger'
    : value >= HOT_AT
      ? 'bg-cue-warn'
      : 'bg-cue-lime';

  return (
    <div
      role="meter"
      aria-label="Audio input level"
      aria-valuenow={Math.round(value)}
      aria-valuemin={0}
      aria-valuemax={100}
      className={`flex h-4 items-center gap-0.5 ${className}`}
    >
      {Array.from({ length: SEGMENTS }).map((_, index) => {
        const lit = index < activeSegments;
        const isPeak = index === peakSegment - 1 && !lit;

        return (
          <div
            key={index}
            className={`h-full flex-1 rounded-sm transition-[background-color,opacity] duration-75 ${
              lit ? runColor : isPeak ? 'bg-cue-text/50' : 'bg-white/[0.08]'
            }`}
          />
        );
      })}
    </div>
  );
}
