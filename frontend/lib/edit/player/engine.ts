import { logger } from '@/lib/logger';
import { locate, mixOf, SOURCE_STRIDE, totalLength, type EditDoc, type Span } from '../doc';
import { flowsInto, nextJump, steer, type Jump } from '../playback';
import type { EditSource } from '../api';
import { AudioGraph, Channel, channelsOf, type ChannelStatus } from './channel';
import { SoundBed } from './soundBed';
import { ClipSound } from './clipSound';
import { MixMeter } from './meter';
import type { MeterReading } from '../loudness';
import { TransitionDriver, type TransitionView } from './transition';
import { showsBoth } from '../transitions';
import { peopleGainAt, quietRanges, type Range } from '../voiceover';
import { entryOf, isFreeze, isReversed, speedOf, type ClipTiming } from '../clipTime';
import { camOffsetOf } from '../angleSync';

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
 *
 * Several sources (other takes and files of the show, lib/edit/sources.ts):
 * each source's files are channels of their own, playing at the source's own
 * time (`source - offset`). Only the channels of the source under the clock
 * play; when the next cut changes source, the arriving source's channels are
 * already seeked to where they start (`cue`) while they wait, so the change
 * is a start and not a seek, and the leaving ones fade out and stop.
 *
 * Speed, reverse and freeze frames (lib/edit/clipTime.ts): a clip at another speed plays its elements at that
 * multiple of the clock's rate (browsers keep the pitch of a voice, as iMovie's Preserve Pitch does). A reversed
 * clip or a freeze frame is picture only: its elements stay paused and are seeked to the frame the clock wants,
 * like scrubbing, so they are silent; a freeze frame is one seek.
 *
 * Transitions (player/transition.ts): during a dissolve, push or wipe the far
 * side of the cut plays too. The waiting deck is readied half a transition
 * early and started by the driver; at the cut the decks swap without stopping
 * the one that leaves, which plays on until the window ends; the driver owns
 * whatever plays the other source's side, and `view()` tells the preview what
 * to draw.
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
const EPS = 0.0005;

/** True when a moment of the source axis is in this channel's source (each source has a slot of its own). */
const here = (c: Channel, source: number) => Math.floor((source + EPS) / SOURCE_STRIDE) * SOURCE_STRIDE === c.spec.offset;
const ARM_MS = 45;
/** Reversed clips and freeze frames are shown by seeking paused elements, never by playing them. */
const stepped = (c: ClipTiming) => isFreeze(c) || isReversed(c);
const END_SEC = 0.05;

export class PlayerEngine {
  private doc: EditDoc;
  private total: number;
  private readonly graph = new AudioGraph();
  private readonly channels: Channel[] = [];
  /** Added music and effects (soundBed.ts), on the same clock and graph. */
  readonly sounds: SoundBed;
  /** Clip volume and fades, and detached clip sounds (clipSound.ts). */
  readonly clipSound: ClipSound;
  /** The mix meter on the monitor bus (meter.ts). */
  private readonly meter: MixMeter;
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
  private readonly transitions: TransitionDriver;
  private readonly takeDuration: number;
  /** Where a voiceover replaces the people (lib/edit/voiceover.ts), and the people's gain set for now. */
  private quiet: Range[] = [];
  /** People soloed in the preview (setSolo). */
  private solo: ReadonlySet<string> = new Set();
  private quietGain = 1;

  constructor(source: EditSource, doc: EditDoc) {
    this.doc = doc;
    this.total = totalLength(doc);
    this.takeDuration = source.duration;
    this.transitions = new TransitionDriver(this.channels, () => this.plan());
    this.transitions.setDoc(doc, this.takeDuration);
    this.addChannels(channelsOf(source));
    this.state = { playing: false, waiting: false, rate: 1, status: {} };
    this.sounds = new SoundBed(this.graph, doc);
    this.sounds.setDoc(doc, this.total);
    this.clipSound = new ClipSound(this.graph, () => this.channels.map((c) => c.spec));
    this.clipSound.setDoc(doc);
    this.quiet = quietRanges(doc);
    this.applyMix();
    this.meter = new MixMeter(this.graph);
    // The noise gates wait for the worklet; set them once it runs.
    void this.graph.ready.then((ok) => { if (ok) this.applyMix(); });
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
  /** The picture a channel shows now (its playing deck), for drawing a thumbnail of it (multicam/AngleViewer.tsx); null for none. */
  picture(channel: string): HTMLVideoElement | null { const el = this.channels.find((c) => c.spec.id === channel)?.deck.el; return el instanceof HTMLVideoElement ? el : null; }
  /** The transition showing now, for the preview to draw (null outside one). */
  transitionView(): TransitionView | null { return this.transitions.view(this.t); }
  /** For measuring sync: every active element's time against where the clock wants it. */
  probe(): Array<{ id: string; error: number; status: ChannelStatus }> {
    const pos = locate(this.doc, this.t);
    return this.channels.filter((c) => !pos || here(c, pos.source)).map((c) => ({ id: c.spec.id, error: pos ? c.deck.el.currentTime - (pos.source - c.spec.offset - c.shift) : 0, status: c.status }));
  }

  /** The mix meter's latest reading (null while nothing plays or before the worklet runs). */
  readMeter(): MeterReading | null { return this.meter.read(); }

  /** The level each person's gate sees now, dBFS RMS (their loudest file of the sources playing). */
  voiceLevels(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const c of this.channels) {
      const v = c.voiceLevel();
      if (v !== null && c.needed) out[c.spec.personId] = Math.max(out[c.spec.personId] ?? -Infinity, v);
    }
    return out;
  }

  /** Plays an added source's files too (its place `at` on the source axis). Once per source. */
  /**
   * Plays an added source at its place. Given again with other files (its cleaned voices became ready, or were
   * turned off), only the channels whose file or sound changed are made again, each in the tile its old one was in.
   */
  addSource(source: EditSource, at: number): void {
    const specs = channelsOf(source, source.recordingId, at);
    const mine = this.channels.filter((c) => c.spec.src === source.recordingId);
    const changed = specs.filter((spec) => { const had = mine.find((c) => c.spec.id === spec.id); return !had || had.spec.ref.url !== spec.ref.url || had.spec.audible !== spec.audible; });
    if (mine.length > 0 && changed.length === 0) return;
    for (const spec of changed) {
      const had = mine.find((c) => c.spec.id === spec.id);
      const host = had?.attachedTo() ?? null;
      if (had) { had.destroy(); this.channels.splice(this.channels.indexOf(had), 1); }
      this.addChannels([spec]);
      if (host) this.attach(spec.id, host);
    }
    this.applyMix();
    this.plan();
  }

  private addChannels(specs: ReturnType<typeof channelsOf>): void {
    for (const spec of specs) {
      const c = new Channel(spec, this.graph, () => logger.warn('editor: a file would not play', { channel: spec.id }));
      c.shift = this.shiftOf(c);
      this.channels.push(c);
    }
  }

  /** A silent camera's sync offset (lib/edit/angleSync.ts); a file that carries the sound heard never moves. */
  private shiftOf(c: Channel): number {
    return c.spec.kind === 'camera' && !c.spec.audible ? camOffsetOf(this.doc, c.spec.ref.trackId) : 0;
  }

  setDoc(doc: EditDoc): void {
    this.doc = doc;
    this.total = totalLength(doc);
    this.transitions.setDoc(doc, this.takeDuration);
    this.sounds.setDoc(doc, this.total);
    this.clipSound.setDoc(doc);
    this.quiet = quietRanges(doc);
    for (const c of this.channels) c.shift = this.shiftOf(c);
    this.applyMix();
    this.moveTo(Math.min(this.t, this.total), true);
  }

  /**
   * Recording a voiceover: how loud the edit plays meanwhile (0 muted, 1 as it is; the mic would pick up
   * speakers), and which sounds stay silent (the take being recorded again). Called with (1, []) after.
   */
  monitor(level: number, hold: string[] = []): void {
    const ctx = this.graph.ctx;
    if (ctx && this.graph.monitor) this.graph.monitor.gain.setTargetAtTime(Math.max(0, Math.min(1, level)), ctx.currentTime, 0.01);
    this.sounds.hold(hold);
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
    this.clipSound.destroy();
    this.meter.destroy();
    this.graph.close();
    this.stateSubs.clear();
    this.timeSubs.clear();
  }

  /** `keepSounds`: the document changed, the clock did not jump, so sounds playing go on (their changes are applied in place). */
  private moveTo(edited: number, keepSounds = false): void {
    this.t = edited;
    this.base = { t: edited, wall: performance.now() };
    this.index = locate(this.doc, edited)?.index ?? 0;
    if (!keepSounds) { this.sounds.reset(); this.clipSound.reset(); }
    this.disarm();
    this.plan();
  }

  private disarm(): void { window.clearTimeout(this.armed); this.armed = 0; }

  /**
   * Hears only these people (none: everyone), for checking one voice. Preview only, as in every
   * editor's solo: nothing is saved and the export is not changed. Added sounds are silent meanwhile.
   */
  setSolo(ids: ReadonlyArray<string>): void {
    this.solo = new Set(ids);
    this.clipSound.setSolo(this.solo);
    this.applyMix();
  }

  private applyMix(): void {
    const soloing = this.solo.size > 0;
    for (const c of this.channels) {
      const mix = mixOf(this.doc, c.spec.personId);
      const person = this.doc.people[c.spec.personId];
      const heard = c.spec.audible && !mix.muted;
      c.needed = (c.spec.visual && !mix.hidden) || heard;
      c.setVolume(heard && (!soloing || this.solo.has(c.spec.personId)) ? mix.volume : 0);
      c.setVoice(person?.voice, person?.mix);
      c.setPan(person?.mix?.pan ?? 0);
    }
    this.graph.setDuck(this.doc.audio.duckDb);
    const ctx = this.graph.ctx;
    if (ctx && this.graph.sounds) this.graph.sounds.gain.setTargetAtTime(soloing ? 0 : 1, ctx.currentTime, 0.01);
  }

  /** Finds the next cut playback will cross and readies the decks on its far side: the waiting deck within a source, the active deck of a source that is about to start. */
  private plan(): void {
    this.jump = nextJump(this.doc, this.index);
    if (!this.jump) return;
    const now = this.doc.clips[this.index]?.start ?? 0;
    // With a dissolve, push or wipe at this cut the far side starts half a transition early (transition.ts).
    const into = this.transitions.into(this.jump.index);
    const to = into ? this.transitions.incomingStart(into) : this.jump.to;
    const busy = this.transitions.claimsStandby(this.t);
    for (const c of this.channels) {
      const local = to - c.spec.offset - c.shift;
      if (!c.needed || !here(c, this.jump.to) || local >= c.end - END_SEC) continue;
      if (!here(c, now)) c.cue(local); else if (!busy) c.prepare(local);
    }
  }

  /** The clock reached a cut: swap to the waiting decks (or seek, when one was not ready); at a change of source, start the arriving source and stop the leaving one. */
  private cross(pos: Span): void {
    const from = this.doc.clips[this.index]?.start ?? 0;
    const go = this.playing && this.rate > 0 && !this.holding && !stepped(pos.clip);
    const tr = this.transitions.into(pos.index);
    // Both sides show: what leaves plays on (the driver stops it when the window ends) and what arrives is already running.
    const both = Boolean(tr && showsBoth(tr.kind));
    // Set first: an element started below plays at the arriving clip's speed.
    this.index = pos.index;
    for (const c of this.channels) {
      if (c.failed) continue;
      const local = entryOf(pos.clip) - c.spec.offset - c.shift;
      const arriving = here(c, pos.clip.start);
      const leaving = here(c, from);
      if (leaving && !arriving) { if (!both) c.leave(); continue; }
      if (!arriving) continue;
      if (!leaving) {
        if (both && c.near(c.deck, local)) { c.away = false; if (go && c.needed && c.deck.el.paused) this.start(c); } else if (c.cuedAt(local)) { if (go && c.needed) this.start(c); } else if (c.needed) c.seek(c.deck, local);
      } else if (both && c.near(c.standby, local)) {
        c.swap('keep');
        if (go && c.needed && c.deck.el.paused) this.start(c);
      } else if (c.standbyReadyAt(local)) {
        c.swap(tr ? 'dip' : 'cut');
        if (go && c.needed) this.start(c);
      } else if (c.needed) c.seek(c.deck, local);
    }
    this.t = pos.from;
    this.base = { t: pos.from, wall: performance.now() };
    this.plan();
  }

  /** The clock's rate times the speed of the clip playing now. */
  private clipRate(): number { const clip = this.doc.clips[this.index]; return this.rate * (clip ? speedOf(clip) : 1); }

  private start(c: Channel): void {
    c.away = false;
    c.deck.el.preservesPitch = true;
    c.deck.el.playbackRate = this.clipRate();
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
    this.transitions.update(this.t, this.playing && !this.holding, this.rate);
    this.sounds.update(this.t, this.playing && this.rate === 1 && !this.holding);
    this.clipSound.update(this.t, this.playing && this.rate === 1 && !this.holding);
    this.quieten();
    this.publish();
  }

  /** The people's sound under a voiceover that replaces them: down to nothing, with the export's short fade. */
  private quieten(): void {
    const g = this.graph.people;
    const ctx = this.graph.ctx;
    if (!g || !ctx) return;
    const want = peopleGainAt(this.quiet, this.t);
    if (Math.abs(want - this.quietGain) < 0.001) return;
    this.quietGain = want;
    g.gain.setTargetAtTime(want, ctx.currentTime, 0.005);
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
    const running = this.playing && this.rate > 0 && !stepped(pos.clip);
    let blocked = false;
    const live: Channel[] = [];
    for (const c of this.channels) {
      const el = c.deck.el;
      // Playing the other source's side of a transition: the driver holds it.
      if (this.transitions.holds(c, this.t)) continue;
      // Channels of another source wait (a cued one keeps its place for the next change of source).
      if (!here(c, pos.source)) {
        if (!el.paused && !c.away) el.pause();
        c.status = c.failed ? 'failed' : 'idle';
        continue;
      }
      const local = pos.source - c.spec.offset - c.shift;
      const present = local >= 0 && local < c.end - END_SEC;
      if (c.failed || !c.needed || !present) {
        if (!el.paused) el.pause();
        c.status = c.failed ? 'failed' : present ? 'idle' : 'absent';
        continue;
      }
      const error = el.currentTime - local;
      // Sent once per place: an element that lands a little off its target is steered once it plays, not seeked again.
      const sent = c.deck.target !== null && Math.abs(c.deck.target - local) <= 0.001;
      if ((!running || this.holding) && Math.abs(error) > ALIGN_SEC && !el.seeking && !sent) c.seek(c.deck, local);
      const ready = el.readyState >= 3 && !el.seeking;
      c.status = ready ? 'ready' : el.readyState < 1 ? 'loading' : 'buffering';
      if (!ready) blocked = true;
      live.push(c);
    }
    if (!running) {
      for (const c of live) if (!c.deck.el.paused) c.deck.el.pause();
      // A reversed clip or a freeze frame is shown by seeking: the clock runs on and never waits for it.
      if (this.playing && this.rate > 0 && this.holding) { this.holding = false; this.base = { t: this.t, wall: performance.now() }; }
      return;
    }
    if (blocked) { this.holding = true; for (const c of live) if (!c.deck.el.paused) c.deck.el.pause(); return; }
    if (this.holding) {
      this.holding = false;
      this.base = { t: this.t, wall: performance.now() };
      for (const c of live) this.start(c);
      return;
    }
    for (const c of live) this.correct(c, pos.source - c.spec.offset - c.shift);
  }

  private correct(c: Channel, source: number): void {
    const el = c.deck.el;
    if (el.paused) { c.seek(c.deck, source); this.start(c); return; }
    let error = el.currentTime - source;
    // The element's own speed (a clip at 2x): its frames step that much further, and slips are judged in the viewer's time (playback.ts steer).
    const rate = this.clipRate();
    if (c.spec.visual) {
      // A picture's reported time can step with its frames; a short average keeps those steps from being chased.
      c.slip = Math.abs(error - c.slip) > 0.1 * Math.max(1, Math.abs(rate)) ? error : c.slip * 0.7 + error * 0.3;
      error = c.slip;
    }
    const s = steer(error, c.steering, !c.spec.audible, rate);
    c.steering = s.action === 'steer';
    if (s.action === 'seek') { c.seek(c.deck, source); c.slip = 0; return; }
    const speed = rate * s.speed;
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
