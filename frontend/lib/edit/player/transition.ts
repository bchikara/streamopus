import { editedToSource, rangesOf, SOURCE_STRIDE, type EditDoc } from '../doc';
import { placeTransitions, showsBoth, transitionAtTime, transitionGains, type PlacedTransition } from '../transitions';
import type { Channel, Deck } from './channel';

/**
 * Plays transitions in the preview (the export draws the same ones: backend services/export/planTransitions.ts).
 *
 * A transition sits on a cut, half before and half after (lib/edit/transitions.ts). For a dissolve, push or wipe
 * both clips play during it: before the cut the clip that starts is already running half a transition early, and
 * after the cut the clip that ended runs on for half a transition. Within one source the two are the channel's two
 * decks (the waiting deck, readied for the cut anyway, starts early; after the swap the old deck keeps going);
 * between sources they are each source's own channels. Each is held to the clock like the engine holds the main
 * picture, holds its edge frame where there is no more footage (or `hold` is on), and is stopped when the window
 * ends. The sound of both sides follows the transition (equal power; a dip fades each side on its own).
 *
 * The picture is drawn by preview/TransitionLayer.tsx from `view()`: which element shows which person on each
 * side, and how far the transition has gone. Dips need no second side: they only darken or lighten the picture.
 */

const EPS = 0.0005;
const slot = (t: number) => Math.floor((t + EPS) / SOURCE_STRIDE) * SOURCE_STRIDE;

/** One side of a transition for drawing: the source moment it shows and the element per channel id. */
export interface SideView { source: number; els: Map<string, HTMLMediaElement> }
export interface TransitionView { placed: PlacedTransition; mix: number; level: number; before: boolean; a: SideView; b: SideView }

export class TransitionDriver {
  private placed: PlacedTransition[] = [];
  private active: PlacedTransition | null = null;
  private doc: EditDoc | null = null;

  constructor(private readonly channels: Channel[], private readonly onRelease: () => void) {}

  setDoc(doc: EditDoc, takeDuration: number): void {
    this.doc = doc;
    this.placed = placeTransitions(doc, rangesOf(doc, takeDuration)).filter((p) => p.halfFrames > 0);
    if (this.active && !this.placed.some((p) => p.clip === this.active?.clip && p.at === this.active.at && p.half === this.active.half && p.kind === this.active.kind)) this.release();
  }

  /** The transition whose window holds edited time `t`. */
  windowAt(t: number): PlacedTransition | null {
    return this.placed.find((p) => t >= p.at - p.half - 1e-4 && t < p.at + p.half) ?? null;
  }

  /** The transition into the clip at `index`. */
  into(index: number): PlacedTransition | null { return this.placed.find((p) => p.index === index) ?? null; }

  /** Where the clip after the cut starts playing: early by half a transition when both sides show (not before what it may show). */
  incomingStart(p: PlacedTransition): number { return showsBoth(p.kind) ? Math.max(p.bLimit, p.bStart - p.half) : p.bStart; }

  /** After the cut of a dissolve, push or wipe within one source, the waiting deck is the clip that ended: the engine must not ready it for the next cut yet. */
  claimsStandby(t: number): boolean {
    const w = this.windowAt(t);
    return Boolean(w && showsBoth(w.kind) && t >= w.at - EPS);
  }

  /** True while this channel plays the other source's side of a transition (the engine leaves it alone). */
  holds(c: Channel, t: number): boolean {
    const w = this.windowAt(t);
    if (!w || !showsBoth(w.kind)) return false;
    const a = slot(w.aEnd);
    const b = slot(w.bStart);
    if (a === b) return false;
    return c.spec.offset === (t < w.at ? b : a);
  }

  /** The element a channel uses for side A or B. */
  private deckFor(c: Channel, w: PlacedTransition, side: 'a' | 'b', before: boolean): Deck | undefined {
    const same = slot(w.aEnd) === slot(w.bStart);
    return same && (side === 'b') === before ? c.ensureStandby() : c.deck;
  }

  /** Keeps the other side of the window in step with the clock and sets both sides' sound. `running`: the clock is moving forwards or backwards at `rate`. */
  update(t: number, running: boolean, rate: number): void {
    const w = this.windowAt(t);
    if (w !== this.active) { this.release(); this.active = w; }
    if (!w) return;
    const before = t < w.at;
    const { mix, level } = transitionAtTime(w, t);
    const g = transitionGains(w.kind, mix, level, before);
    const both = showsBoth(w.kind);
    for (const c of this.channels) {
      if (c.failed || !c.needed) continue;
      const inA = c.spec.offset === slot(w.aEnd);
      const inB = c.spec.offset === slot(w.bStart);
      if (!inA && !inB) continue;
      if (inA) {
        const d = this.deckFor(c, w, 'a', before);
        if (d) c.level(d, g.a);
        if (d && both && !before) this.drive(c, d, Math.min(w.aEnd + (t - w.at), w.aLimit) - c.spec.offset - c.shift, w.aEnd + (t - w.at) > w.aLimit, running, rate);
      }
      if (inB) {
        const d = this.deckFor(c, w, 'b', before);
        if (d) c.level(d, g.b);
        if (d && both && before) this.drive(c, d, Math.max(w.bStart - (w.at - t), w.bLimit) - c.spec.offset - c.shift, w.bStart - (w.at - t) < w.bLimit, running && rate > 0, rate);
      }
    }
  }

  /** Holds a side's element to where the clock wants it: playing and steered, or still on its edge frame (`frozen`). */
  private drive(c: Channel, d: Deck, target: number, frozen: boolean, running: boolean, rate: number): void {
    const el = d.el;
    const end = Number.isFinite(el.duration) && el.duration > 0 ? el.duration - 0.05 : Infinity;
    const at = Math.min(target, end);
    if (!running || frozen || target >= end) {
      if (!el.paused) el.pause();
      if (!el.seeking && Math.abs(el.currentTime - at) > 0.02 && (d.target === null || Math.abs(d.target - at) > 0.001)) c.seek(d, at);
      return;
    }
    const error = el.currentTime - at;
    if (el.paused) {
      if (Math.abs(error) > 0.05) c.seek(d, at);
      el.playbackRate = rate;
      void el.play().catch(() => undefined);
      return;
    }
    // In the viewer's seconds, as the engine's steering (lib/edit/playback.ts steer): a clip at 2x slips twice the source time per frame.
    const slip = Math.abs(error) / Math.max(0.25, Math.abs(rate));
    if (slip > 0.3) { c.seek(d, at); return; }
    const speed = rate * (slip > 0.03 ? (error > 0 ? 0.92 : 1.08) : 1);
    if (Math.abs(el.playbackRate - speed) > 0.001) el.playbackRate = speed;
  }

  /** The window ended (or the clock left it): the side that is no longer shown stops, levels go back, and the engine readies its next cut. */
  release(): void {
    const w = this.active;
    this.active = null;
    if (!w) return;
    for (const c of this.channels) {
      if (c.spec.offset !== slot(w.aEnd) && c.spec.offset !== slot(w.bStart)) continue;
      const spare = c.standby;
      if (spare) { spare.el.pause(); c.level(spare, 0); }
      c.level(c.deck, 1);
    }
    this.onRelease();
  }

  /** What the preview draws now, or null outside a transition. */
  view(t: number): TransitionView | null {
    const w = this.windowAt(t);
    if (!w) return null;
    const before = t < w.at;
    const { mix, level } = transitionAtTime(w, t);
    // The side that is the clip under the clock shows what the clock maps to (its speed or direction counted in).
    const now = this.doc ? editedToSource(this.doc, t) : null;
    const a: SideView = { source: before ? now ?? w.aEnd - (w.at - t) : Math.min(w.aEnd + (t - w.at), w.aLimit), els: new Map() };
    const b: SideView = { source: before ? Math.max(w.bStart - (w.at - t), w.bLimit) : now ?? w.bStart + (t - w.at), els: new Map() };
    for (const c of this.channels) {
      if (!c.spec.visual) continue;
      if (c.spec.offset === slot(w.aEnd)) { const d = this.deckFor(c, w, 'a', before); if (d) a.els.set(c.spec.id, d.el); }
      if (c.spec.offset === slot(w.bStart)) { const d = this.deckFor(c, w, 'b', before); if (d) b.els.set(c.spec.id, d.el); }
    }
    return { placed: w, mix, level, before, a, b };
  }
}
