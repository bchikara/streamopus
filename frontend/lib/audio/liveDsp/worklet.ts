import { createGate } from '../../edit/voiceFx';
import { createCompressor } from '../../edit/mix';
import { createDeesser } from '../../edit/voiceRepair';
import { createPitchShifter } from './voiceEffects';

/**
 * A brick-wall peak limiter with no lookahead (a live voice cannot wait): the gain drops at once to keep
 * every sample under `ceiling` (linear) and recovers over `releaseMs`. Self-contained (sent as source
 * text to the audio thread). Writes each sample's gain to `gains` when given.
 */
export function createLimiter(sampleRate: number, ceiling: number, releaseMs: number) {
  const rel = Math.exp(-1 / ((releaseMs * sampleRate) / 1000));
  let g = 1;
  return (chs: Float32Array[], n: number, gains?: Float32Array) => {
    const c = chs.length;
    for (let i = 0; i < n; i++) {
      let peak = 0;
      for (let k = 0; k < c; k++) peak = Math.max(peak, Math.abs(chs[k][i]));
      const target = peak > ceiling ? ceiling / peak : 1;
      g = target < g ? target : target + (g - target) * rel;
      for (let k = 0; k < c; k++) {
        const v = chs[k][i] * g;
        chs[k][i] = v > ceiling ? ceiling : v < -ceiling ? -ceiling : v;
      }
      if (gains) gains[i] = g;
    }
  };
}

/** What the live chain posts to its port about every 50 ms (the panel's meter): levels in dBFS, reduction in dB (<= 0). */
export interface LiveMeter { inDb: number; outDb: number; grDb: number; gateOpen: boolean }

/**
 * The live mic chain's AudioWorklet module (lib/audio/liveDsp/chain.ts loads it):
 *   `cue-live-dsp`  noise gate (ffmpeg agate's model, the editor's createGate) -> de-esser (the editor's)
 *                   -> compressor (ffmpeg acompressor's model, the editor's) -> limiter, settings by
 *                   processorOptions and later by port messages (no rebuild, so no click mid-word);
 *                   posts a LiveMeter every ~50 ms: input and output peaks and the compressor+limiter
 *                   reduction; the gate shows as open or closed.
 *   `cue-live-pitch` the higher/deeper voice (voiceEffects.ts createPitchShifter), mono.
 */
export const LIVE_WORKLET_SOURCE = `
const createGate = ${createGate.toString()};
const createCompressor = ${createCompressor.toString()};
const createDeesser = ${createDeesser.toString()};
const createLimiter = ${createLimiter.toString()};
const createPitchShifter = ${createPitchShifter.toString()};
const db = (v) => (v > 1e-6 ? 20 * Math.log10(v) : -120);
class CueLiveDsp extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.gg = new Float32Array(128); this.gc = new Float32Array(128); this.gl = new Float32Array(128);
    this.acc = { inPeak: 0, outPeak: 0, red: 1, gate: 1, n: 0 };
    this.set(options.processorOptions || {});
    this.alive = true;
    this.port.onmessage = (e) => { if (e.data && e.data.end) this.alive = false; else this.set(e.data || {}); };
  }
  set(p) {
    const g = p.gate, d = p.deess, c = p.comp;
    this.gate = g ? createGate(sampleRate, g.threshold, g.ratio, g.attackMs, g.releaseMs, g.knee, g.range) : null;
    this.deess = d ? createDeesser(sampleRate, d.b, d.a, d.eb0, d.ep, d.floor, d.threshold, d.ratio, d.attackMs, d.releaseMs, d.knee) : null;
    this.comp = c ? createCompressor(sampleRate, c.threshold, c.ratio, c.attackMs, c.releaseMs, c.knee, c.makeup) : null;
    this.lim = p.limiter ? createLimiter(sampleRate, p.ceiling, 80) : null;
  }
  process(inputs, outputs) {
    const input = inputs[0] || [];
    const out = outputs[0];
    if (!this.alive) return false;
    if (input.length === 0) return true;
    const n = out[0].length;
    if (this.gg.length < n) { this.gg = new Float32Array(n); this.gc = new Float32Array(n); this.gl = new Float32Array(n); }
    const chs = [];
    const a = this.acc;
    for (let k = 0; k < out.length; k++) {
      const src = input[Math.min(k, input.length - 1)];
      out[k].set(src);
      chs.push(out[k]);
      for (let i = 0; i < n; i++) a.inPeak = Math.max(a.inPeak, Math.abs(src[i]));
    }
    this.gg.fill(1); this.gc.fill(1); this.gl.fill(1);
    if (this.gate) this.gate(chs, n, this.gg);
    if (this.deess) this.deess(chs, n);
    if (this.comp) this.comp(chs, n, this.gc);
    if (this.lim) this.lim(chs, n, this.gl);
    for (let i = 0; i < n; i++) {
      a.red = Math.min(a.red, this.gc[i] * this.gl[i]);
      a.gate = Math.min(a.gate, this.gg[i]);
      for (let k = 0; k < chs.length; k++) a.outPeak = Math.max(a.outPeak, Math.abs(chs[k][i]));
    }
    a.n += n;
    if (a.n >= sampleRate / 20) {
      this.port.postMessage({ inDb: db(a.inPeak), outDb: db(a.outPeak), grDb: Math.min(0, db(a.red)), gateOpen: !this.gate || a.gate > 0.5 });
      this.acc = { inPeak: 0, outPeak: 0, red: 1, gate: 1, n: 0 };
    }
    return true;
  }
}
class CueLivePitch extends AudioWorkletProcessor {
  constructor(options) { super(); this.alive = true; this.port.onmessage = () => { this.alive = false; }; this.run = createPitchShifter(sampleRate, (options.processorOptions || {}).ratio || 1); }
  process(inputs, outputs) {
    if (!this.alive) return false;
    const input = inputs[0] || [];
    const out = outputs[0];
    if (input.length === 0) return true;
    out[0].set(input[0]);
    this.run(out[0], out[0].length);
    for (let k = 1; k < out.length; k++) out[k].set(out[0]);
    return true;
  }
}
registerProcessor('cue-live-dsp', CueLiveDsp);
registerProcessor('cue-live-pitch', CueLivePitch);
`;
