import type { Layer, Scene } from './scene';

/**
 * The presenter's side of a slide deck (tracker web-slides P2): which decks
 * are on air and where they sit on the canvas, who may advance them, and the
 * presenter window's clock. Mirrors backend utils/presenter.ts maySlide.
 * Pure: checked by lib/stage/__checks__/presenter.check.mjs.
 */

export interface Rect { x: number; y: number; w: number; h: number }
export interface Deck { layer: Layer; srcs: string[]; index: number; rect: Rect }

const srcsOf = (l: Layer): string[] => String(l.props.srcs ?? '').split('|').filter(Boolean);
const isDeck = (l: Layer): boolean => l.visible && l.type === 'slideshow' && l.props.advance === 'click' && srcsOf(l).length > 0;
const clampIndex = (i: number, n: number) => Math.max(0, Math.min(n - 1, Math.round(i) || 0));

/** A rect inside a parent rect (both in percent of their canvas) in percent of the outer canvas. */
export const within = (outer: Rect, inner: Rect): Rect => ({ x: outer.x + (inner.x * outer.w) / 100, y: outer.y + (inner.y * outer.h) / 100, w: (inner.w * outer.w) / 100, h: (inner.h * outer.h) / 100 });

/** Every click-to-advance deck on air, the scene's own first, then those inside its Scene sources (placed through them). */
export function decksOf(scene: Scene | null | undefined): Deck[] {
  if (!scene) return [];
  const own = scene.layers.filter(isDeck).map((l) => ({ layer: l, rect: { x: l.x, y: l.y, w: l.w, h: l.h } }));
  const nested = scene.layers.filter((l) => l.visible && l.type === 'scene').flatMap((holder) => {
    const child = (scene.nested ?? []).find((s) => s.id === String(holder.props.sceneId));
    return child ? child.layers.filter(isDeck).map((l) => ({ layer: l, rect: within(holder, l) })) : [];
  });
  return [...own, ...nested].map(({ layer, rect }) => {
    const srcs = srcsOf(layer);
    return { layer, srcs, index: clampIndex(Number(layer.props.index), srcs.length), rect };
  });
}

/** Next or previous within the deck; null at either end. */
export function step(deck: Pick<Deck, 'index' | 'srcs'>, by: number): number | null {
  const next = clampIndex(deck.index + by, deck.srcs.length);
  return next === deck.index ? null : next;
}

/** Keys a presentation clicker or a keyboard sends: forward, back, or nothing. */
export function keyStep(key: string): 1 | -1 | 0 {
  if (key === 'PageDown' || key === 'ArrowRight' || key === 'ArrowDown' || key === ' ' || key === 'n' || key === 'N') return 1;
  if (key === 'PageUp' || key === 'ArrowLeft' || key === 'ArrowUp' || key === 'p' || key === 'P' || key === 'Backspace') return -1;
  return 0;
}

export function maySlide(state: { hostId: string; producers: string[]; presenters?: string[] } | null | undefined, me: string): boolean {
  if (!state || !me) return false;
  return me === state.hostId || state.producers.includes(me) || (state.presenters ?? []).includes(me);
}

/** 0:07, 12:30, 1:02:03. */
export function clockText(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
