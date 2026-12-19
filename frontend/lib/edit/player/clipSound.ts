import { mediaUrl } from '../api';
import { mixOf, SOURCE_STRIDE, type EditDoc, type EditSound } from '../doc';
import { clipCurve, heardTakeSounds } from '../clipAudio';
import { gainOn, rowKeys, rowPoints, type GainPoint } from '../clipGain';
import { VoiceChain } from './voiceChain';
import { steer } from '../playback';
import { soundLength } from '../sounds';
import type { AudioGraph, ChannelSpec } from './channel';

/**
 * Per-clip sound in the preview, on the player's clock and the same Web Audio graph as the people.
 *
 * Clip volume and fades: the level curve (lib/edit/clipGain.ts, the export's own rule word for word)
 * is written on the `clips` bus every frame as straight ramps on the audio clock, a little ahead,
 * so the preview multiplies the people's sound exactly as the export multiplies its samples.
 *
 * Detached clip sounds (sounds with `src` TAKE_SOUND): for each, every heard person of its source
 * gets an audio element of their own sound file, held to the clock at the row's SOURCE time (steered
 * like a long music bed, soundBed.ts), with the row's volume and fades times the person's volume
 * written the same way, into the `speech` bus (so it ducks music like the speech it is). They play
 * at normal speed only, like added sounds.
 */

/** How far ahead the ramps are written each frame. */
const LOOK_SEC = 0.1;
/** Elements are sent to their start this long before they are needed. */
const PRELOAD_SEC = 2;

/** Writes a curve onto a gain: ramps from now to LOOK_SEC ahead while the clock runs, else the level at `t`. */
function writeCurve(param: AudioParam, ctx: AudioContext, t: number, points: ReadonlyArray<GainPoint>, scale: number, running: boolean): void {
  const now = ctx.currentTime;
  param.cancelScheduledValues(now);
  param.setValueAtTime(gainOn(points, t) * scale, now);
  if (!running || points.length === 0) return;
  for (const [pt, g] of points) if (pt > t && pt < t + LOOK_SEC) param.linearRampToValueAtTime(g * scale, now + (pt - t));
  param.linearRampToValueAtTime(gainOn(points, t + LOOK_SEC) * scale, now + LOOK_SEC);
}

interface Voice { key: string; row: EditSound; spec: ChannelSpec; el: HTMLAudioElement; node: MediaElementAudioSourceNode; gain: GainNode; pan: StereoPannerNode; fx: VoiceChain | null; steering: boolean }

const slotOf = (source: number) => Math.floor((source + 0.0005) / SOURCE_STRIDE) * SOURCE_STRIDE;

export class ClipSound {
  private doc: EditDoc | null = null;
  private curve: GainPoint[] = [];
  private readonly voices = new Map<string, Voice>();
  private flat = true;
  /** People soloed in the preview (none: everyone is heard). */
  private solo: ReadonlySet<string> = new Set();

  constructor(private readonly graph: AudioGraph, private readonly specs: () => ChannelSpec[]) {}

  setDoc(doc: EditDoc): void {
    this.doc = doc;
    this.curve = clipCurve(doc);
  }

  setSolo(solo: ReadonlySet<string>): void { this.solo = solo; }

  /** Called every frame. `running`: the clock moves forwards at normal speed with nothing waiting. */
  update(t: number, running: boolean): void {
    const ctx = this.graph.ctx;
    if (!ctx || !this.doc) return;
    if (this.graph.clips && (this.curve.length || !this.flat)) {
      writeCurve(this.graph.clips.gain, ctx, t, this.curve, 1, running);
      this.flat = this.curve.length === 0;
    }
    const wanted = new Set<string>();
    for (const row of heardTakeSounds(this.doc)) {
      for (const spec of this.specs()) {
        if (!spec.audible || spec.offset !== slotOf(row.start)) continue;
        const key = `${row.id}|${spec.id}|${spec.ref.url}`;
        wanted.add(key);
        const v = this.voices.get(key) ?? this.make(key, row, spec, ctx);
        v.row = row;
        this.drive(v, t, running, ctx);
      }
    }
    for (const [key, v] of [...this.voices]) if (!wanted.has(key)) { this.drop(v); this.voices.delete(key); }
  }

  /** The clock jumped: every element is placed again from the new time. */
  reset(): void { for (const v of this.voices.values()) { v.el.pause(); v.steering = false; } }

  /** Read by tests: each detached voice's element time against where the clock wants it. */
  probe(t: number): Array<{ row: string; channel: string; error: number | null }> {
    return [...this.voices.values()].map((v) => {
      const len = soundLength(v.row);
      const inside = t >= v.row.at && t < v.row.at + len;
      return { row: v.row.id, channel: v.spec.id, error: inside ? v.el.currentTime - this.want(v, t) : null };
    });
  }

  destroy(): void {
    for (const v of this.voices.values()) this.drop(v);
    this.voices.clear();
  }

  private make(key: string, row: EditSound, spec: ChannelSpec, ctx: AudioContext): Voice {
    const el = document.createElement('audio');
    el.crossOrigin = 'use-credentials';
    el.preload = 'auto';
    el.src = mediaUrl(spec.ref);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const node = ctx.createMediaElementSource(el);
    // The person's voice EQ and gate, as on their own sound (voiceChain.ts; the export does the same).
    const fx = spec.kind === 'screen' ? null : new VoiceChain(ctx, gain);
    node.connect(fx?.input ?? gain);
    // Their pan after the level, as on their own channel (channel.ts).
    const pan = ctx.createStereoPanner();
    this.graph.route(gain, pan);
    if (this.graph.speech) pan.connect(this.graph.speech);
    const v: Voice = { key, row, spec, el, node, gain, pan, fx, steering: false };
    this.voices.set(key, v);
    return v;
  }

  /** Where this person's file should be now for the row (seconds into the file). */
  private want(v: Voice, t: number): number { return v.row.start + (t - v.row.at) - v.spec.offset; }

  private drive(v: Voice, t: number, running: boolean, ctx: AudioContext): void {
    const { row, el } = v;
    const len = soundLength(row);
    const want = this.want(v, t);
    const inside = t >= row.at && t < row.at + len && want < v.spec.ref.duration;
    const mix = mixOf(this.doc as EditDoc, v.spec.personId);
    const level = mix.muted || (this.solo.size > 0 && !this.solo.has(v.spec.personId)) ? 0 : mix.volume;
    const person = this.doc?.people[v.spec.personId];
    v.fx?.set(person?.voice, this.graph.worklets, person?.mix);
    const pan = person?.mix?.pan ?? 0;
    if (Math.abs(v.pan.pan.value - pan) > 1e-4) v.pan.pan.value = pan;
    writeCurve(v.gain.gain, ctx, t, rowPoints(row.at, len, row.volume, row.fadeIn ?? 0, row.fadeOut ?? 0, rowKeys(row.at, row.start, row.keys)), level, running && inside);
    if (!running || !inside || level === 0) {
      if (!el.paused) el.pause();
      v.steering = false;
      const start = row.start - v.spec.offset;
      // Waiting just before it: sent to its first moment so it starts at once.
      if (t < row.at && t > row.at - PRELOAD_SEC && Math.abs(el.currentTime - start) > 0.02 && !el.seeking) el.currentTime = start;
      if (!running && inside && Math.abs(el.currentTime - want) > 0.05 && !el.seeking) el.currentTime = want;
      return;
    }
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

  private drop(v: Voice): void {
    v.el.pause();
    v.el.removeAttribute('src');
    v.el.load();
    v.node.disconnect();
    v.fx?.destroy();
    this.graph.unroute(v.gain);
    v.pan.disconnect();
  }
}
