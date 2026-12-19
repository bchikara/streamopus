import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import type { EditDoc, EditSound } from '../doc';
import { steer } from '../playback';
import { gainAt, heardSounds, soundLength } from '../sounds';
import { gainOn, rowKeys, rowPoints } from '../clipGain';
import type { AudioGraph } from './channel';

/**
 * Plays an edit's added sounds (doc.sounds) on the player's clock, through
 * the same Web Audio graph as the people, so volume, fades and ducking match
 * the export (planAudio.ts; ducking in duck.ts).
 *
 * Short files (up to BUFFER_MAX_SEC of them used) are decoded once and
 * scheduled on the audio clock, sample-exact: when playback starts, every
 * sound gets a start time worked out from the editor's clock, with its fades
 * written as gain ramps. Longer files (a full-length music bed) play from a
 * media element held to the clock like the take's own files (steer).
 * Sounds play at normal speed only; while shuttling at 2x or 4x, scrubbing
 * backwards or waiting for a file, they are silent.
 * A voiceover (kind 'voice', lib/edit/voiceover.ts) is speech: it goes to the
 * speech bus, so it lowers the ducked music as a person does. While a take is
 * re-recorded the take it replaces is held silent (`hold`).
 */

const BUFFER_MAX_SEC = 180;
/** A sound already under the clock starts this far ahead (its offset in the file moved on to match), so it is never scheduled in the past. */
const LEAD_SEC = 0.01;
/** The audio clock and the editor's clock may part this far before everything is scheduled again. */
const DRIFT_SEC = 0.05;
const DRIFT_EVERY_MS = 500;

interface ElementFile { kind: 'element'; el: HTMLAudioElement; node: MediaElementAudioSourceNode; /** The sound it is playing for now (one element serves every sound made from its file). */ owner: Voice | null }
type File = { kind: 'buffer'; buffer: AudioBuffer } | ElementFile | { kind: 'loading' } | { kind: 'failed' };
interface Voice { sound: EditSound; key: string; gain: GainNode; node: AudioBufferSourceNode | null; file: File; steering: boolean }

/** Where the browser fetches an added sound: Cue's own uploads through the owner-only endpoint, anything else as it is. */
export function soundUrl(src: string): string {
  const own = /^\/api\/setups\/assets\/([\w.-]+)$/.exec(src);
  return own ? `${API_BASE_URL}/api/edit-sounds/file/${own[1]}` : src;
}

const timing = (s: EditSound, total: number) => `${s.src}|${s.at}|${s.start}|${s.end}|${total}`;

export class SoundBed {
  private doc: EditDoc;
  private total = 0;
  private readonly files = new Map<string, File>();
  private readonly voices = new Map<string, Voice>();
  /** The audio-clock time at which the editor's clock showed `t0`. */
  private epoch: { t0: number; c0: number } | null = null;
  private checked = 0;
  private held = new Set<string>();

  constructor(private readonly graph: AudioGraph, doc: EditDoc) {
    this.doc = doc;
  }

  setDoc(doc: EditDoc, total: number): void { this.doc = doc; this.total = total; }

  /** Keeps these sounds silent (a take being recorded again); an empty list lets them play. */
  hold(ids: string[]): void { this.held = new Set(ids); }

  /** For the timeline and tests: how each file is doing. */
  status(src: string): 'loading' | 'ready' | 'failed' {
    const f = this.files.get(src);
    return !f || f.kind === 'loading' ? 'loading' : f.kind === 'failed' ? 'failed' : 'ready';
  }

  /** Called every frame. `running`: the clock is moving forwards at normal speed with nothing waiting. */
  update(t: number, running: boolean): void {
    const ctx = this.graph.ctx;
    if (!ctx) return;
    const heard = heardSounds(this.doc).filter((s) => !this.held.has(s.id));
    for (const s of heard) this.load(s);
    if (!running) { if (this.epoch) this.stopAll(); return; }
    const now = this.renderTime(ctx);
    if (!this.epoch) this.epoch = { t0: t, c0: now };
    else if (performance.now() - this.checked > DRIFT_EVERY_MS) {
      this.checked = performance.now();
      if (Math.abs(this.epoch.c0 + (t - this.epoch.t0) - now) > DRIFT_SEC) { this.stopAll(); this.epoch = { t0: t, c0: now }; }
    }
    this.reconcile(heard, t, ctx);
  }

  /** The clock jumped (a seek): everything is scheduled again from the new place. */
  reset(): void { this.stopAll(); }

  /** Read by tests: each playing sound's scheduled audio-clock start for its first sample, and the clock mapping. */
  probe(): { epoch: { t0: number; c0: number } | null; voices: Array<{ id: string; kind: string; position?: number }> } {
    const pos = (v: Voice) => (v.file.kind === 'element' && this.epoch ? v.file.el.currentTime : undefined);
    return { epoch: this.epoch, voices: [...this.voices.values()].map((v) => ({ id: v.sound.id, kind: v.file.kind, ...(pos(v) !== undefined ? { position: pos(v) } : {}) })) };
  }

  destroy(): void {
    this.stopAll();
    for (const f of this.files.values()) if (f.kind === 'element') { f.el.pause(); f.el.removeAttribute('src'); f.el.load(); f.node.disconnect(); }
    this.files.clear();
  }

  /** The audio clock's time for "now" as it enters the graph (what media elements feed in now). */
  private renderTime(ctx: AudioContext): number {
    const ts = ctx.getOutputTimestamp?.();
    if (!ts || !ts.contextTime || !ts.performanceTime) return ctx.currentTime;
    return ts.contextTime + (performance.now() - ts.performanceTime) / 1000 + (ctx.baseLatency || 0) + (ctx.outputLatency || 0);
  }

  private load(s: EditSound): void {
    if (this.files.has(s.src) || !this.graph.ctx) return;
    const longest = Math.max(...this.doc.sounds.filter((x) => x.src === s.src).map((x) => x.end));
    if (longest > BUFFER_MAX_SEC) { this.files.set(s.src, this.makeElement(s.src)); return; }
    this.files.set(s.src, { kind: 'loading' });
    const ctx = this.graph.ctx;
    void fetch(soundUrl(s.src), { credentials: 'include' })
      .then((r) => { if (!r.ok) throw new Error(`status ${r.status}`); return r.arrayBuffer(); })
      .then((data) => ctx.decodeAudioData(data))
      .then((buffer) => { this.files.set(s.src, { kind: 'buffer', buffer }); })
      .catch((e: unknown) => { this.files.set(s.src, { kind: 'failed' }); logger.warn('editor: a sound would not load', { src: s.src.slice(0, 80), error: (e as Error)?.message }); });
  }

  private makeElement(src: string): File {
    const ctx = this.graph.ctx as AudioContext;
    const el = document.createElement('audio');
    el.crossOrigin = 'use-credentials';
    el.preload = 'auto';
    el.src = soundUrl(src);
    el.addEventListener('error', () => { this.files.set(src, { kind: 'failed' }); });
    return { kind: 'element', el, node: ctx.createMediaElementSource(el), owner: null };
  }

  /** Starts what should be playing and is not, re-shapes what changed, stops what is gone. */
  private reconcile(heard: EditSound[], t: number, ctx: AudioContext): void {
    const wanted = new Set<string>();
    for (const s of heard) {
      const file = this.files.get(s.src);
      if (!file || file.kind === 'loading' || file.kind === 'failed') continue;
      const end = Math.min(s.at + soundLength(s), this.total);
      if (end <= t) continue;
      wanted.add(s.id);
      const key = timing(s, this.total);
      const v = this.voices.get(s.id);
      if (!v || v.key !== key || v.file !== file) { if (v) this.stop(v); this.voices.set(s.id, this.start(s, key, file, t, ctx)); continue; }
      if (v.sound !== s) { this.shape(v, s, t, ctx); this.bus(v, s); v.sound = s; }
    }
    for (const v of [...this.voices.values()]) if (!wanted.has(v.sound.id)) { this.stop(v); this.voices.delete(v.sound.id); }
    for (const f of this.files.values()) if (f.kind === 'element') this.driveFile(f, t);
  }

  /** A long file's element plays for whichever of its sounds is under the clock (a looped bed is several sounds of one file). */
  private driveFile(f: ElementFile, t: number): void {
    const v = [...this.voices.values()].find((x) => x.file === f && t >= x.sound.at && t < x.sound.at + soundLength(x.sound));
    if (!v) { if (!f.el.paused) f.el.pause(); return; }
    if (f.owner !== v) { f.node.disconnect(); f.node.connect(v.gain); f.owner = v; }
    this.drive(v, f, t);
  }

  /** The audio-clock time at which the editor's clock will show `t`. */
  private at(t: number): number { const e = this.epoch as { t0: number; c0: number }; return e.c0 + (t - e.t0); }

  private start(s: EditSound, key: string, file: File, t: number, ctx: AudioContext): Voice {
    const gain = ctx.createGain();
    const v: Voice = { sound: s, key, gain, node: null, file, steering: false };
    if (file.kind === 'buffer') {
      const node = ctx.createBufferSource();
      node.buffer = file.buffer;
      node.connect(gain);
      const from = Math.max(s.at, t);
      let when = this.at(from);
      let offset = s.start + (from - s.at);
      const floor = ctx.currentTime + LEAD_SEC;
      if (when < floor) { offset += floor - when; when = floor; }
      const stopAt = this.at(Math.min(s.at + soundLength(s), this.total));
      if (stopAt > when && offset < s.end) { node.start(when, offset, s.end - offset); node.stop(stopAt); }
      v.node = node;
    }
    this.graph.route(gain, this.busOf(s));
    this.shape(v, s, t, ctx);
    return v;
  }

  /** A voiceover is speech; anything else is lowered under speech or plays as it is. */
  private busOf(s: EditSound): GainNode {
    if (s.kind === 'voice') return this.graph.speech as GainNode;
    return s.duck ? (this.graph.ducked as GainNode) : (this.graph.plain as GainNode);
  }

  private bus(v: Voice, s: EditSound): void {
    if (this.busOf(v.sound) === this.busOf(s)) return;
    this.graph.unroute(v.gain);
    this.graph.route(v.gain, this.busOf(s));
  }

  /** Writes the volume and fades as gain ramps on the audio clock (linear, as ffmpeg's afade). */
  private shape(v: Voice, s: EditSound, t: number, ctx: AudioContext): void {
    const g = v.gain.gain;
    const length = soundLength(s);
    const begin = Math.max(ctx.currentTime, this.at(Math.max(t, s.at)));
    const into = Math.max(0, t - s.at);
    g.cancelScheduledValues(0);
    if (s.keys?.length) {
      // Volume points: the export's own curve for this sound (backend planAudio.ts soundChain), written as ramps.
      const points = rowPoints(s.at, length, s.volume, s.fadeIn ?? 0, s.fadeOut ?? 0, rowKeys(s.at, s.start, s.keys));
      const from = Math.max(t, s.at);
      g.setValueAtTime(gainOn(points, from), begin);
      for (const [pt, level] of points) if (pt > from) g.linearRampToValueAtTime(level, this.at(pt));
      return;
    }
    g.setValueAtTime(gainAt(s, Math.min(into, length)), begin);
    const fi = s.fadeIn ?? 0;
    const fo = s.fadeOut ?? 0;
    if (fi > 0 && into < fi) g.linearRampToValueAtTime(gainAt(s, fi), this.at(s.at + fi));
    if (fo > 0) {
      const foStart = s.at + length - fo;
      if (t < foStart) g.setValueAtTime(gainAt(s, length - fo), this.at(foStart));
      g.linearRampToValueAtTime(0, this.at(s.at + length));
    }
  }

  /** A long sound on a media element: held to the clock (sound only, so it is steered gently). */
  private drive(v: Voice, file: ElementFile, t: number): void {
    const el = file.el;
    const s = v.sound;
    const want = s.start + (t - s.at);
    if (t < s.at || want >= s.end) { if (!el.paused) el.pause(); return; }
    if (el.paused) {
      if (Math.abs(el.currentTime - want) > 0.02) el.currentTime = want;
      if (el.readyState >= 3) void el.play().catch(() => undefined);
      return;
    }
    const r = steer(el.currentTime - want, v.steering);
    v.steering = r.action === 'steer';
    if (r.action === 'seek') el.currentTime = want;
    else if (Math.abs(el.playbackRate - r.speed) > 0.001) el.playbackRate = r.speed;
  }

  private stop(v: Voice): void {
    const ctx = this.graph.ctx;
    if (v.node) { try { v.node.stop(); } catch { /* never started */ } v.node.disconnect(); }
    if (v.file.kind === 'element' && v.file.owner === v) { v.file.el.pause(); v.file.node.disconnect(); v.file.owner = null; }
    if (ctx) v.gain.gain.cancelScheduledValues(0);
    this.graph.unroute(v.gain);
  }

  private stopAll(): void {
    for (const v of this.voices.values()) this.stop(v);
    this.voices.clear();
    this.epoch = null;
  }
}
