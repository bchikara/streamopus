/**
 * The media carousel: the slideshow source on a timer, rotating images and
 * short silent videos with a transition. Which item shows is a pure function
 * of time (counted from `epoch`, the moment the layer came on, or 0), so the
 * studio preview and the stream page show the same item at the same moment
 * instead of each running its own timer.
 */

export const CAROUSEL_TRANSITIONS = ['cut', 'fade', 'slide', 'wipe'] as const;
export type CarouselTransition = (typeof CAROUSEL_TRANSITIONS)[number];
export const CAROUSEL_LABEL: Record<CarouselTransition, string> = { cut: 'Cut', fade: 'Crossfade', slide: 'Slide', wipe: 'Wipe' };

const VIDEO_EXT = /\.(mp4|webm|mov|m4v)(\?|#|$)/i;
/** A carousel item that plays as a (silent, looping) video rather than a picture. */
export const isVideoSrc = (src: string): boolean => VIDEO_EXT.test(src);

export const readTransition = (v: unknown): CarouselTransition => ((CAROUSEL_TRANSITIONS as readonly string[]).includes(String(v)) ? (v as CarouselTransition) : 'cut');

export interface CarouselFrame {
  /** Item on screen (or coming in). */
  index: number;
  /** Item going out during a transition, else null. */
  prev: number | null;
  /** Progress of the transition, 0 to 1 (1 when settled). */
  p: number;
  /** Which slot of time this is; stays the same for one item's turn, so elements keep their identity. */
  slot: number;
}

/** Transition length: up to 0.8 s, never more than a third of an item's time. */
export const transitionMs = (seconds: number, kind: CarouselTransition): number => (kind === 'cut' ? 0 : Math.min(800, (seconds * 1000) / 3));

/** The carousel at time `t`: n items, `seconds` each, counted from `epoch`. */
export function carouselAt(n: number, seconds: number, t: number, epoch = 0, kind: CarouselTransition = 'cut'): CarouselFrame {
  if (n <= 0) return { index: 0, prev: null, p: 1, slot: 0 };
  const per = Math.max(1, seconds) * 1000;
  const elapsed = Math.max(0, t - epoch);
  const slot = Math.floor(elapsed / per);
  const index = slot % n;
  const into = elapsed - slot * per;
  const tm = transitionMs(seconds, kind);
  if (n < 2 || slot === 0 || tm === 0 || into >= tm) return { index, prev: null, p: 1, slot };
  return { index, prev: (slot - 1) % n, p: into / tm, slot };
}

/** Local time of the next change (a transition starting or ending), for a renderer that redraws only then. */
export function carouselNext(n: number, seconds: number, t: number, epoch = 0, kind: CarouselTransition = 'cut'): number {
  const per = Math.max(1, seconds) * 1000;
  const elapsed = Math.max(0, t - epoch);
  const slotStart = epoch + Math.floor(elapsed / per) * per;
  const tm = transitionMs(seconds, kind);
  return n >= 2 && tm > 0 && t < slotStart + tm ? slotStart + tm : slotStart + per;
}
