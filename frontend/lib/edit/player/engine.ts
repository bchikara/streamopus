import { logger } from '@/lib/logger';
import { locate, mixOf, totalLength, type EditDoc, type Span } from '../doc';
import { flowsInto, nextJump, steer, type Jump } from '../playback';
import type { EditSource } from '../api';
import { AudioGraph, Channel, channelsOf, type ChannelStatus } from './channel';
import { SoundBed } from './soundBed';

/**
 * Plays the take as edited.
 *
 * One clock, in EDITED seconds, driven by the computer's own timer. Every
 * frame the clock is turned into "which clip, which SOURCE second" and each
 * media element is held to that: small slips are steered by playing a touch
 * faster or slower, large ones are re-seeked (lib/edit/playback.ts `steer`).
 * If any element that is shown or heard is not ready to play, the clock
 * stops and everything waits, so nobody drifts while one file buffers.
 *
 * Crossing a cut: each channel keeps a second element already seeked to the
 * other side of the next cut. A few milliseconds before the clock reaches
 * the cut a timer is set for the exact moment; then the elements swap. Clips
 * that follow each other in the take (a split with nothing removed) play
 * straight through with no swap.
 *
 * Going backwards (J) the elements stay paused and are re-seeked as the
 * clock runs back: picture only, like scrubbing.
 */

export interface PlayerState {
  playing: boolean;
  /** Playing, but held while something buffers. */
  waiting: boolean;
  /** 1, 2, 4 forwards; -1, -2, -4 backwards. */
  rate: number;
  status: Record<string, ChannelStatus>;
}

const ALIGN_SEC = 0.02;
const ARM_MS = 45;
const END_SEC = 0.05;

export class PlayerEngine {
  private doc: EditDoc;
  private total: number;
  private readonly graph = new AudioGraph();
  private readonly channels: Channel[];
  /** Added music and effects (soundBed.ts), on the same clock and graph. */
  readonly sounds: SoundBed;
  private t = 0;
  private base = { t: 0, wall: 0 };
  private playing = false;
  private holding = false;
  private rate = 1;
  private index = 0;
  private jump: Jump | null = null;
  private armed = 0;
  private raf = 0;
  private beat = 0;
  private state: PlayerState;
  private stateKey = '';
  private readonly stateSubs = new Set<() => void>();
  private readonly timeSubs = new Set<(t: number) => void>();

  constructor(source: EditSource, doc: EditDoc) {
    this.doc = doc;
    this.total = totalLength(doc);
    this.channels = channelsOf(source).map((spec) => new Channel(spec, this.graph, () => logger.warn('editor: a file would not play', { channel: spec.id })));
    this.state = { playing: false, waiting: false, rate: 1, status: {} };
    this.sounds = new SoundBed(this.graph, doc);
    this.sounds.setDoc(doc, this.total);
    this.applyMix();
    this.plan();
    const loop = () => { this.tick(); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
    // Frames stop in a background tab; this keeps the clock and the cuts going there.
    this.beat = window.setInterval(() => { if (document.hidden) this.tick(); }, 200);
  }

  get time(): number { return this.t; }
  get length(): number { return this.total; }
  getState = (): PlayerState => this.state;
  subscribe = (fn: () => void): (() => void) => { this.stateSubs.add(fn); return () => this.stateSubs.delete(fn); };
  onTime(fn: (t: number) => void): () => void { this.timeSubs.add(fn); fn(this.t); return () => this.timeSubs.delete(fn); }
  /** For measuring (tests only): the audio context and the speech and added-sound buses, to listen to. */
  taps(): { ctx: AudioContext | null; speech: GainNode | null; sounds: GainNode | null; ready: Promise<boolean> } { return { ctx: this.graph.ctx, speech: this.graph.speech, sounds: this.graph.sounds, ready: this.graph.ready }; }
  attach(channel: string, host: HTMLElement | null): void { this.channels.find((c) => c.spec.id === channel)?.attach(host); }
  /** For measuring sync: every active element's time against where the clock wants it. */
  probe(): Array<{ id: string; error: number; status: ChannelStatus }> {
    const pos = locate(this.doc, this.t);
    return this.channels.map((c) => ({ id: c.spec.id, error: pos ? c.deck.el.currentTime - pos.source : 0, status: c.status }));
  }

  setDoc(doc: EditDoc): void {
    this.doc = doc;
    this.total = totalLength(doc);
    this.sounds.setDoc(doc, this.total);
    this.applyMix();
    this.moveTo(Math.min(this.t, this.total), true);
  }

  play(): void {
    this.graph.resume();
    if (this.t >= this.total - END_SEC) this.moveTo(0);
    this.rate = 1;
    this.playing = true;
    this.holding = true;
  }
  pause(): void {
    this.playing = false;
    this.rate = 1;
    this.disarm();
  }
  toggle(): void { if (this.playing) this.pause(); else this.play(); }
  seek(edited: number): void { this.moveTo(Math.min(this.total, Math.max(0, edited))); }
  step(delta: number): void { this.pause(); this.seek(this.t + delta); }
  /** L and J: play that way, twice as fast on each press (up to 4x). */
  shuttle(dir: 1 | -1): void {
    this.graph.resume();
    const same = this.playing && Math.sign(this.rate) === dir;
    this.rate = same ? dir * Math.min(4, Math.abs(this.rate) * 2) : dir;
    this.playing = true;
    this.holding = dir > 0;
    this.base = { t: this.t, wall: performance.now() };
    this.disarm();
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    window.clearInterval(this.beat);
    this.disarm();
    for (const c of this.channels) c.destroy();
    this.sounds.destroy();
    this.graph.close();
    this.stateSubs.clear();
    this.timeSubs.clear();
  }

  /** `keepSounds`: the document changed, the clock did not jump, so sounds playing go on (their changes are applied in place). */
  private moveTo(edited: number, keepSounds = false): void {
    this.t = edited;
    this.base = { t: edited, wall: performance.now() };
    this.index = locate(this.doc, edited)?.index ?? 0;
    if (!keepSounds) this.sounds.reset();
    this.disarm();
    this.plan();
  }

  private disarm(): void { window.clearTimeout(this.armed); this.armed = 0; }

  private applyMix(): void {
    for (const c of this.channels) {
      const mix = mixOf(this.doc, c.spec.personId);
      const heard = c.spec.audible && !mix.muted;
      c.needed = (c.spec.visual && !mix.hidden) || heard;
      c.setVolume(heard ? mix.volume : 0);
    }
  }

  /** Finds the next cut playback will cross and readies the waiting decks on its far side. */
  private plan(): void {
    this.jump = nextJump(this.doc, this.index);
    if (!this.jump) return;
    for (const c of this.channels) if (c.needed && this.jump.to < c.end - END_SEC) c.prepare(this.jump.to);
  }

  /** The clock reached a cut: swap to the waiting decks (or seek, when one was not ready). */
  private cross(pos: Span): void {
    for (const c of this.channels) {
      if (c.failed) continue;
      if (c.standbyReadyAt(pos.clip.start)) {
        c.swap();
        if (this.playing && this.rate > 0 && !this.holding && c.needed) this.start(c);
      } else if (c.needed) c.seek(c.deck, pos.clip.start);
    }
    this.t = pos.from;
    this.base = { t: pos.from, wall: performance.now() };
    this.index = pos.index;
    this.plan();
  }

  private start(c: Channel): void {
    c.deck.el.playbackRate = this.rate;
    void c.deck.el.play().catch((e: unknown) => { if ((e as Error)?.name !== 'AbortError') { c.failed = true; logger.warn('editor: play was refused', e); } });
  }

  private tick(): void {
    const now = performance.now();
    if (this.playing && !this.holding) this.t = this.base.t + ((now - this.base.wall) / 1000) * this.rate;
    if (this.playing && this.rate > 0 && this.t >= this.total) { this.t = this.total; this.pause(); }
    if (this.playing && this.rate < 0 && this.t <= 0) { this.t = 0; this.pause(); }
    const pos = locate(this.doc, this.t);
    if (!pos) return;
    if (pos.index !== this.index) {
      const flows = this.playing && this.rate > 0 && pos.index === this.index + 1 && flowsInto(this.doc.clips[this.index], pos.clip);
      if (flows) { this.index = pos.index; this.plan(); } else if (this.playing && this.rate > 0 && pos.index === this.jump?.index) this.cross(pos);
      else this.moveTo(this.t);
    }
    this.arm(now);
    this.follow(locate(this.doc, this.t) ?? pos);
    this.sounds.update(this.t, this.playing && this.rate === 1 && !this.holding);
    this.publish();
  }

  /** Close to a cut: set a timer for the exact moment instead of waiting for the next frame. */
  private arm(now: number): void {
    if (this.armed || !this.jump || !this.playing || this.holding || this.rate <= 0) return;
    const ms = ((this.jump.at - this.t) / this.rate) * 1000;
    if (ms > ARM_MS || ms <= 0) return;
    const jump = this.jump;
    this.armed = window.setTimeout(() => {
      this.armed = 0;
      if (this.jump !== jump || !this.playing || this.holding) return;
      const pos = locate(this.doc, jump.at);
      if (pos) this.cross(pos);
    }, Math.max(0, ms - (performance.now() - now)));
  }

  /** Holds every element to the clock; stops the clock while one that matters is not ready. */
  private follow(pos: Span & { source: number }): void {
    const running = this.playing && this.rate > 0;
    let blocked = false;
    const live: Channel[] = [];
    for (const c of this.channels) {
      const el = c.deck.el;
      const present = pos.source < c.end - END_SEC;
      if (c.failed || !c.needed || !present) {
        if (!el.paused) el.pause();
        c.status = c.failed ? 'failed' : present ? 'idle' : 'absent';
        continue;
      }
      const error = el.currentTime - pos.source;
      // Sent once per place: an element that lands a little off its target is steered once it plays, not seeked again.
      const sent = c.deck.target !== null && Math.abs(c.deck.target - pos.source) <= 0.001;
      if ((!running || this.holding) && Math.abs(error) > ALIGN_SEC && !el.seeking && !sent) c.seek(c.deck, pos.source);
      const ready = el.readyState >= 3 && !el.seeking;
      c.status = ready ? 'ready' : el.readyState < 1 ? 'loading' : 'buffering';
      if (!ready) blocked = true;
      live.push(c);
    }
    if (!running) { for (const c of live) if (!c.deck.el.paused) c.deck.el.pause(); return; }
    if (blocked) { this.holding = true; for (const c of live) if (!c.deck.el.paused) c.deck.el.pause(); return; }
    if (this.holding) {
      this.holding = false;
      this.base = { t: this.t, wall: performance.now() };
      for (const c of live) this.start(c);
      return;
    }
    for (const c of live) this.correct(c, pos.source);
  }

  private correct(c: Channel, source: number): void {
    const el = c.deck.el;
    if (el.paused) { c.seek(c.deck, source); this.start(c); return; }
    let error = el.currentTime - source;
    if (c.spec.visual) {
      // A picture's reported time can step with its frames; a short average keeps those steps from being chased.
      c.slip = Math.abs(error - c.slip) > 0.1 ? error : c.slip * 0.7 + error * 0.3;
      error = c.slip;
    }
    const s = steer(error, c.steering, !c.spec.audible);
    c.steering = s.action === 'steer';
    if (s.action === 'seek') { c.seek(c.deck, source); c.slip = 0; return; }
    const speed = this.rate * s.speed;
    if (Math.abs(el.playbackRate - speed) > 0.001) el.playbackRate = speed;
  }

  private publish(): void {
    for (const fn of this.timeSubs) fn(this.t);
    const status: Record<string, ChannelStatus> = {};
    for (const c of this.channels) status[c.spec.id] = c.status;
    const key = `${this.playing}|${this.holding}|${this.rate}|${Object.values(status).join(',')}`;
    if (key === this.stateKey) return;
    this.stateKey = key;
    this.state = { playing: this.playing, waiting: this.playing && this.holding && this.rate > 0, rate: this.rate, status };
    for (const fn of this.stateSubs) fn();
  }
}
