/**
 * Pure sums of the timeline view: zoom limits, ruler ticks, which waveform
 * detail to ask for, and where a dragged clip would land.
 * Checked by lib/edit/__checks__/doc.check.mjs.
 */

import type { Span } from './doc';

export const MAX_PX_PER_SEC = 400;
const STEPS = [0.1, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
export const PEAK_RATES = [10, 20, 50, 100] as const;
export type PeakRate = (typeof PEAK_RATES)[number];

/** The zoom that shows the whole edit in the view. */
export const fitZoom = (viewPx: number, totalSec: number) => (totalSec > 0 && viewPx > 0 ? viewPx / totalSec : 50);

/** Zoom held between "the whole edit fits" (or less, for short edits) and a few frames per pixel. */
export function clampZoom(pxPerSec: number, viewPx: number, totalSec: number): number {
  const min = Math.min(fitZoom(viewPx, totalSec), MAX_PX_PER_SEC);
  return Math.min(MAX_PX_PER_SEC, Math.max(min, pxPerSec));
}

/** The scroll position that keeps the time under `anchorPx` (from the view's left) in place across a zoom. */
export function scrollForZoom(scrollLeft: number, anchorPx: number, from: number, to: number): number {
  return Math.max(0, ((scrollLeft + anchorPx) / from) * to - anchorPx);
}

/** Seconds between labelled ruler ticks: the smallest round step at least `minPx` wide. */
export function tickStep(pxPerSec: number, minPx = 90): number {
  return STEPS.find((s) => s * pxPerSec >= minPx) ?? STEPS[STEPS.length - 1];
}

/** Waveform points per second worth loading at a zoom: about one per two pixels, from what the server offers. */
export function peakRate(pxPerSec: number): PeakRate {
  return PEAK_RATES.find((r) => r >= pxPerSec / 2) ?? 100;
}

/** The loudest point between two source times. */
export function peakBetween(peaks: ArrayLike<number>, per: number, from: number, to: number): number {
  const a = Math.max(0, Math.floor(from * per));
  const b = Math.min(peaks.length - 1, Math.max(a, Math.ceil(to * per) - 1));
  let top = 0;
  for (let i = a; i <= b; i++) if (peaks[i] > top) top = peaks[i];
  return top;
}

/** Where a dragged clip lands: the index (in the list without it) whose slot the edited time falls in, judged by clip middles. */
export function dropIndex(all: ReadonlyArray<Span>, movingId: string, edited: number): number {
  let index = 0;
  for (const s of all) {
    if (s.clip.id === movingId) continue;
    if (edited > (s.from + s.to) / 2) index++;
  }
  return index;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 0:07, 12:05, 1:02:03; with `frames`, hundredths too (0:07.25). */
export function timecode(sec: number, frames = false): string {
  const hundredths = Math.round(Math.max(0, sec) * 100);
  const whole = frames ? Math.floor(hundredths / 100) : Math.floor(Math.max(0, sec));
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const base = h ? `${h}:${pad(m)}:${pad(whole % 60)}` : `${m}:${pad(whole % 60)}`;
  return frames ? `${base}.${pad(hundredths % 100)}` : base;
}
