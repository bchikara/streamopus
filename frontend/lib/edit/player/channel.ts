import { mediaUrl, type EditSource, type MediaRef } from '../api';
import { WORKLET_SOURCE } from './duck';
import { duckParams } from '../mix';
import { FX_WORKLET_SOURCE } from './fxWorklet';
import { VoiceChain } from './voiceChain';
import type { VoiceFx } from '../voiceFx';
import type { PersonMix } from '../mix';

/**
 * One media file of the take in the preview (a person's camera, screen or
 * voice), held as two elements, "decks". The active deck plays; the other
 * waits, already seeked to where playback will land after the next cut, so
 * crossing a cut is a swap and not a seek (a seek stalls picture and sound
 * while the browser finds a keyframe). The second deck is only made when the
 * edit has a cut to cross.
 */

export type ChannelKind = 'camera' | 'screen' | 'voice';
/**
 * `src`: the added source the file belongs to (null for the edit's own take); `offset`: where that
 * source starts on the source axis (lib/edit/doc.ts SOURCE_STRIDE), so its file plays at `source - offset`.
 */
export interface ChannelSpec { id: string; personId: string; kind: ChannelKind; ref: MediaRef; visual: boolean; /** This file carries sound that should be heard. */ audible: boolean; src: string | null; offset: number }
/** `absent`: the file ended before this moment (the person had left). */
export type ChannelStatus = 'loading' | 'buffering' | 'ready' | 'absent' | 'failed' | 'idle';

/** A file's channel id; an added source's files carry its id in front, since the same person can be in several sources. */
export const channelId = (personId: string, kind: ChannelKind, src: string | null = null) => `${src ? `${src}~` : ''}${personId}:${kind}`;

/** A person's other camera (multicam angle `index`, 1 and up); the main camera keeps `channelId(..., 'camera')`. */
export const angleChannelId = (personId: string, index: number, src: string | null = null) => `${channelId(personId, 'camera', src)}${index}`;

/**
 * Every file the preview plays of one source. A camera file is heard only when the person has no separate voice file.
 * A person's other cameras play too, silent and always in step (lib/edit/angles.ts): a switch is then a swap of
 * pictures already playing, never a seek (Premiere and Final Cut play every angle of a multicam clip at once).
 */
export function channelsOf(source: EditSource, src: string | null = null, offset = 0): ChannelSpec[] {
  const out: ChannelSpec[] = [];
  const at = { src, offset };
  for (const p of source.people) {
    if (p.video) out.push({ id: channelId(p.id, 'camera', src), personId: p.id, kind: 'camera', ref: p.video, visual: true, audible: !p.audio && p.video.hasAudio === true, ...at });
    if (p.video) (p.angles ?? []).forEach((ref, i) => out.push({ id: angleChannelId(p.id, i + 1, src), personId: p.id, kind: 'camera', ref, visual: true, audible: false, ...at }));
    if (p.screen) out.push({ id: channelId(p.id, 'screen', src), personId: p.id, kind: 'screen', ref: p.screen, visual: true, audible: p.screen.hasAudio === true, ...at });
    if (p.audio) out.push({ id: channelId(p.id, 'voice', src), personId: p.id, kind: 'voice', ref: p.audio, visual: false, audible: true, ...at });
  }
  return out;
}

export interface Deck { el: HTMLMediaElement; gain: GainNode | null; /** Where it was last sent, SOURCE seconds. */ target: number | null }

/**
 * The Web Audio side: one context; a gain per deck (for the short fades at a
 * cut) into a gain per channel (the person's volume, up to 2x) into the
 * `clips` bus (clip volume and fades, clipSound.ts), into the `people` bus, which goes quiet under a voiceover that replaces them
 * (lib/edit/voiceover.ts), into the `speech` bus. Voiceovers join `speech`
 * directly. Added sounds (sounds.ts) go to `ducked` (lowered under the
 * speech by the `cue-duck` worklet, duck.ts) or `plain`, both into `sounds`.
 * `speech` and `sounds` meet in `monitor`, which only recording a voiceover
 * turns down (so the edit's sound does not bleed into the microphone).
 * Every source is made stereo the way the export makes it (`route`).
 * A person's voice EQ and gate (voiceChain.ts) sit between a channel's decks and its volume.
 * The mix meter (`cue-meter`, lib/edit/loudness.ts) listens to `monitor` once the worklets run.
 */
export class AudioGraph {
  readonly ctx: AudioContext | null;
  readonly speech: GainNode | null = null;
  /** The people's channels first: clip volume and fades are written on its gain (clipSound.ts); into `people`. */
  readonly clips: GainNode | null = null;
  readonly people: GainNode | null = null;
  readonly monitor: GainNode | null = null;
  readonly ducked: GainNode | null = null;
  readonly plain: GainNode | null = null;
  readonly sounds: GainNode | null = null;
  /** Resolves true once the worklet is running (until then sounds are not lowered and mono is not -3 dB). */
  readonly ready: Promise<boolean>;
  private live = false;
  /** True once the worklets run: the gate and the meter exist only then. */
  get worklets(): boolean { return this.live; }
  private routes: Array<{ from: AudioNode; to: AudioNode; up: AudioNode | null }> = [];
  private ducker: AudioWorkletNode | null = null;
  private duckDb: number | undefined = undefined;
  private duckSent = false;
  constructor() {
    const Ctor = typeof window !== 'undefined' ? window.AudioContext : undefined;
    this.ctx = Ctor ? new Ctor() : null;
    const ctx = this.ctx;
    if (!ctx) { this.ready = Promise.resolve(false); return; }
    this.speech = ctx.createGain();
    this.clips = ctx.createGain();
    this.people = ctx.createGain();
    this.monitor = ctx.createGain();
    this.clips.connect(this.people);
    this.ducked = ctx.createGain();
    this.plain = ctx.createGain();
    this.sounds = ctx.createGain();
    this.people.connect(this.speech);
    this.monitor.connect(ctx.destination);
    this.speech.connect(this.monitor);
    this.sounds.connect(this.monitor);
    this.plain.connect(this.sounds);
    this.ducked.connect(this.sounds);
    this.ready = this.loadWorklet(ctx);
  }

  private async loadWorklet(ctx: AudioContext): Promise<boolean> {
    if (!ctx.audioWorklet) return false;
    const url = URL.createObjectURL(new Blob([WORKLET_SOURCE, FX_WORKLET_SOURCE], { type: 'application/javascript' }));
    try {
      await ctx.audioWorklet.addModule(url);
      if (ctx.state === 'closed' || !this.speech || !this.ducked || !this.sounds) return false;
      const ducker = new AudioWorkletNode(ctx, 'cue-duck', { numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [2] });
      this.ducked.disconnect();
      this.ducked.connect(ducker, 0, 0);
      this.speech.connect(ducker, 0, 1);
      ducker.connect(this.sounds);
      this.ducker = ducker;
      this.sendDuck();
      this.live = true;
      for (const r of this.routes) { if (r.up) continue; r.from.disconnect(r.to); r.up = this.upmix(r.from, r.to); }
      return true;
    } catch {
      return false;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  private upmix(from: AudioNode, to: AudioNode): AudioNode | null {
    if (!this.ctx || !this.live) { from.connect(to); return null; }
    const up = new AudioWorkletNode(this.ctx, 'cue-upmix', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    from.connect(up).connect(to);
    return up;
  }

  /** Connects a source to a bus the way the export mixes it (a mono file in both channels at -3 dB). */
  route(from: AudioNode, to: AudioNode): void {
    this.routes.push({ from, to, up: this.upmix(from, to) });
  }

  /** Takes a source out of the mix. */
  unroute(from: AudioNode): void {
    for (const r of this.routes.filter((x) => x.from === from)) { from.disconnect(); r.up?.disconnect(); }
    this.routes = this.routes.filter((x) => x.from !== from);
  }

  /** How far the ducked sounds go down under speech (lib/edit/mix.ts duckParams); undefined: the automatic ducking. */
  setDuck(db: number | undefined): void {
    if (db === this.duckDb && this.duckSent) return;
    this.duckDb = db;
    this.duckSent = false;
    this.sendDuck();
  }

  private sendDuck(): void {
    if (!this.ducker) return;
    this.ducker.port.postMessage(duckParams(this.duckDb));
    this.duckSent = true;
  }

  resume(): void { if (this.ctx?.state === 'suspended') void this.ctx.resume().catch(() => undefined); }
  close(): void { if (this.ctx && this.ctx.state !== 'closed') void this.ctx.close().catch(() => undefined); }
}

/** The sound crossfade at a cut: 20 ms, as the export makes it (backend services/export/planAudio.ts CUT_FADE_SAMPLES). */
const FADE_SEC = 0.02;

export class Channel {
  readonly decks: Deck[] = [];
  active = 0;
  status: ChannelStatus = 'loading';
  failed = false;
  steering = false;
  /** A silent camera moved by Sync by sound or a nudge (lib/edit/angleSync.ts): its file plays this many seconds later. */
  shift = 0;
  /** Smoothed slip from the clock, seconds (pictures only; see the engine's `correct`). */
  slip = 0;
  /** Shown or heard right now; a channel that is neither is left paused. */
  needed = true;
  /** Left behind at a change of source (`leave`) and not started since. */
  away = false;
  private host: HTMLElement | null = null;
  private out: GainNode | null = null;
  /** The person's voice EQ and gate, before `out` (a shared screen's sound has none, as in the export). */
  private voice: VoiceChain | null = null;
  private pan: StereoPannerNode | null = null;
  private volume = 1;

  constructor(readonly spec: ChannelSpec, private graph: AudioGraph, private onError: () => void) {
    // Voice EQ and gate, then their volume, then clip volume and fades (clips), then muted under a replacing voiceover (people), then speech.
    if (graph.ctx && graph.clips && spec.audible) {
      this.out = graph.ctx.createGain();
      // Pan after the volume, on the stereo the export makes (StereoPannerNode's law is lib/edit/mix.ts panFilter).
      this.pan = graph.ctx.createStereoPanner();
      graph.route(this.out, this.pan);
      this.pan.connect(graph.clips);
      if (spec.kind !== 'screen') this.voice = new VoiceChain(graph.ctx, this.out);
    }
    this.decks.push(this.makeDeck(true));
  }

  get deck(): Deck { return this.decks[this.active]; }
  /** Where this file really ends: the shorter of what the server says and what the browser found. */
  get end(): number {
    const found = this.deck.el.duration;
    return Number.isFinite(found) && found > 0 ? Math.min(found, this.spec.ref.duration) : this.spec.ref.duration;
  }
  get standby(): Deck | undefined { return this.decks[1 - this.active]; }

  private makeDeck(live: boolean): Deck {
    const el = document.createElement(this.spec.visual ? 'video' : 'audio');
    el.crossOrigin = 'use-credentials';
    el.preload = 'auto';
    if (el instanceof HTMLVideoElement) el.playsInline = true;
    el.style.cssText = `position:absolute;inset:0;width:100%;height:100%;object-fit:${this.spec.kind === 'screen' ? 'contain' : 'cover'};opacity:${live ? 1 : 0}`;
    el.addEventListener('error', () => { this.failed = true; this.onError(); });
    let gain: GainNode | null = null;
    if (!this.spec.audible) el.muted = true;
    else if (this.graph.ctx && this.out) {
      gain = this.graph.ctx.createGain();
      gain.gain.value = live ? 1 : 0;
      this.graph.ctx.createMediaElementSource(el).connect(gain).connect(this.voice?.input ?? this.out);
    }
    el.src = mediaUrl(this.spec.ref);
    if (this.host && this.spec.visual) this.host.appendChild(el);
    return { el, gain, target: null };
  }

  /** Puts the picture inside a tile (or takes it out, with null). */
  /** The tile this channel's picture is shown in, if any. */
  attachedTo(): HTMLElement | null { return this.host; }

  attach(host: HTMLElement | null): void {
    this.host = host;
    if (!this.spec.visual) return;
    for (const d of this.decks) { if (host) host.appendChild(d.el); else d.el.remove(); }
  }

  /** 0 when muted; above 1 needs the Web Audio path (an element alone stops at 1). */
  setVolume(volume: number): void {
    this.volume = volume;
    if (this.out && this.graph.ctx) this.out.gain.setTargetAtTime(volume, this.graph.ctx.currentTime, 0.01);
    else for (const d of this.decks) { d.el.volume = Math.min(1, volume); }
  }

  /** The person's voice EQ and gate, then their mix EQ and compressor (the gate and compressor once the worklet runs; the EQs at once). */
  setVoice(fx: VoiceFx | undefined, mix?: PersonMix): void { this.voice?.set(fx, this.graph.worklets, mix); }

  /** -1 (left) .. 1 (right). */
  setPan(pan: number): void {
    if (this.pan && this.graph.ctx) this.pan.pan.setTargetAtTime(pan, this.graph.ctx.currentTime, 0.01);
  }

  /** The level the gate sees, dBFS RMS; null for a channel without a voice chain. */
  voiceLevel(): number | null { return this.voice ? this.voice.level() : null; }

  seek(deck: Deck, source: number): void {
    deck.target = source;
    deck.el.currentTime = source;
  }

  /** Gets the waiting deck ready at a source time (makes it on first use). */
  prepare(source: number): void {
    const d = this.ensureStandby();
    if (d && (d.target === null || Math.abs(d.target - source) > 0.001)) this.seek(d, source);
  }

  /** The waiting deck, made if this channel has none yet (a transition shows both decks at once). */
  ensureStandby(): Deck | undefined {
    if (this.failed) return undefined;
    if (this.decks.length < 2) { this.decks.push(this.makeDeck(false)); if (!this.out) this.decks[1].el.volume = Math.min(1, this.volume); }
    return this.standby;
  }

  /** A deck's sound level, eased over a few milliseconds (transitions set it every frame). */
  level(deck: Deck, value: number): void {
    const ctx = this.graph.ctx;
    if (deck.gain && ctx) deck.gain.gain.setTargetAtTime(value, ctx.currentTime, 0.004);
  }

  /** True when `deck` shows about `source` and can be drawn (it is already playing through a transition). */
  near(deck: Deck | undefined, source: number, within = 0.15): boolean {
    return Boolean(deck && Math.abs(deck.el.currentTime - source) <= within && deck.el.readyState >= 2 && !deck.el.seeking);
  }

  /** True when the waiting deck sits at `source`, loaded and still. */
  standbyReadyAt(source: number): boolean {
    const d = this.standby;
    return Boolean(d && d.target !== null && Math.abs(d.target - source) <= 0.001 && d.el.readyState >= 2 && !d.el.seeking);
  }

  /** The active deck readied at a time while the channel is not playing (the next clip comes from this channel's source, which is not playing now). */
  cue(source: number): void {
    if (this.failed) return;
    const d = this.deck;
    if (d.target === null || Math.abs(d.target - source) > 0.001) this.seek(d, source);
  }

  /** True when the active deck sits at `source`, loaded and still. */
  cuedAt(source: number): boolean {
    const d = this.deck;
    return d.target !== null && Math.abs(d.target - source) <= 0.001 && d.el.readyState >= 2 && !d.el.seeking;
  }

  /** Stops for now with a quick fade, so leaving a source does not click. Cancelled when the channel is started again meanwhile (`away` false). */
  leave(): void {
    const g = this.deck.gain;
    const ctx = this.graph.ctx;
    this.away = true;
    this.steering = false;
    if (!g || !ctx) { this.deck.el.pause(); return; }
    g.gain.setTargetAtTime(0, ctx.currentTime, FADE_SEC / 3);
    const el = this.deck.el;
    window.setTimeout(() => { if (this.away) el.pause(); g.gain.setTargetAtTime(1, ctx.currentTime, 0.002); }, 30);
  }

  /**
   * The waiting deck takes over (picture swaps, sound cross-fades over a few milliseconds so the cut does not click).
   * In a transition (player/transition.ts) the deck that leaves keeps playing (`keep`) and the transition sets both
   * levels itself; under a dip the arriving deck starts silent (`dip`) and the transition brings it up.
   */
  swap(mode: 'cut' | 'keep' | 'dip' = 'cut'): void {
    const from = this.deck;
    this.active = 1 - this.active;
    const to = this.deck;
    if (mode !== 'keep') from.el.pause();
    from.el.style.opacity = '0';
    to.el.style.opacity = '1';
    this.steering = false;
    if (mode === 'keep') return;
    const now = this.graph.ctx?.currentTime ?? 0;
    from.gain?.gain.setTargetAtTime(0, now, FADE_SEC / 3);
    to.gain?.gain.setTargetAtTime(mode === 'dip' ? 0 : 1, now, FADE_SEC / 3);
  }

  destroy(): void {
    for (const d of this.decks) { d.el.pause(); d.el.removeAttribute('src'); d.el.load(); d.el.remove(); d.gain?.disconnect(); }
    this.voice?.destroy();
    if (this.out) this.graph.unroute(this.out);
    this.pan?.disconnect();
  }
}
