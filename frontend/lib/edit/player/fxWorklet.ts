import { createGate } from '../voiceFx';
import { createMeter, kWeighting } from '../loudness';
import { createCompressor } from '../mix';
import { createDeesser, createDereverb } from '../voiceRepair';

/**
 * The second AudioWorklet module of the preview (the first is duck.ts): `cue-gate`, a person's noise
 * gate (lib/edit/voiceFx.ts createGate, ffmpeg agate line for line; settings in processorOptions),
 * `cue-comp`, a person's compressor (lib/edit/mix.ts createCompressor, ffmpeg acompressor), and
 * `cue-repair`, a person's de-esser and echo reduction (lib/edit/voiceRepair.ts, ffmpeg
 * sidechaincompress and sidechaingate keyed as the export keys them), and `cue-meter`, the mix meter on the monitor bus (lib/edit/loudness.ts), which posts a MeterReading to
 * its port every 100 ms and outputs silence.
 */
export const FX_WORKLET_SOURCE = `
const createGate = ${createGate.toString()};
const createMeter = ${createMeter.toString()};
const createCompressor = ${createCompressor.toString()};
const kWeighting = ${kWeighting.toString()};
const createDeesser = ${createDeesser.toString()};
const createDereverb = ${createDereverb.toString()};
class CueRepair extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const p = options.processorOptions;
    this.run = p.kind === 'deess'
      ? createDeesser(sampleRate, p.b, p.a, p.eb0, p.ep, p.floor, p.threshold, p.ratio, p.attackMs, p.releaseMs, p.knee)
      : createDereverb(sampleRate, p.eb0, p.ep, p.floor, p.scale, p.threshold, p.ratio, p.attackMs, p.releaseMs, p.knee, p.range);
  }
  process(inputs, outputs) {
    const input = inputs[0] || [];
    const out = outputs[0];
    if (input.length === 0) return true;
    const chs = [];
    for (let c = 0; c < input.length && c < out.length; c++) { out[c].set(input[c]); chs.push(out[c]); }
    this.run(chs, out[0].length);
    return true;
  }
}
class CueGate extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const p = options.processorOptions;
    this.run = createGate(sampleRate, p.threshold, p.ratio, p.attackMs, p.releaseMs, p.knee, p.range);
  }
  process(inputs, outputs) {
    const input = inputs[0] || [];
    const out = outputs[0];
    if (input.length === 0) return true;
    const chs = [];
    for (let c = 0; c < input.length && c < out.length; c++) { out[c].set(input[c]); chs.push(out[c]); }
    this.run(chs, out[0].length);
    return true;
  }
}
class CueComp extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const p = options.processorOptions;
    this.run = createCompressor(sampleRate, p.threshold, p.ratio, p.attackMs, p.releaseMs, p.knee, p.makeup);
  }
  process(inputs, outputs) {
    const input = inputs[0] || [];
    const out = outputs[0];
    if (input.length === 0) return true;
    const chs = [];
    for (let c = 0; c < input.length && c < out.length; c++) { out[c].set(input[c]); chs.push(out[c]); }
    this.run(chs, out[0].length);
    return true;
  }
}
class CueMeter extends AudioWorkletProcessor {
  constructor() { super(); this.meter = createMeter(sampleRate, kWeighting(sampleRate)); }
  process(inputs) {
    const input = inputs[0] || [];
    if (input.length === 0) return true;
    const r = this.meter(input, input[0].length);
    if (r) this.port.postMessage(r);
    return true;
  }
}
registerProcessor('cue-gate', CueGate);
registerProcessor('cue-comp', CueComp);
registerProcessor('cue-meter', CueMeter);
registerProcessor('cue-repair', CueRepair);
`;
