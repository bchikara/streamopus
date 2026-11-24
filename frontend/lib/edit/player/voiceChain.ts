import { eqCoeffs, gateParams, hasVoiceFx, type VoiceFx } from '../voiceFx';
import { COMP, hasMixFx, mixEqCoeffs, type PersonMix } from '../mix';

/**
 * One person's voice EQ and noise gate in the preview, between their sound and their volume: the EQ
 * bands as IIRFilterNodes with the export's own coefficients (lib/edit/voiceFx.ts; ffmpeg `biquad`
 * runs the same numbers), then the `cue-gate` worklet (ffmpeg `agate` line for line). An analyser
 * after the EQ, before the gate, gives the level the gate sees, for the People panel's level bar and
 * its threshold mark. After the gate, the person's mix EQ (IIRFilterNodes with lib/edit/mix.ts's
 * coefficients, which the export runs as ffmpeg `biquad`) and compressor (`cue-comp`, ffmpeg
 * `acompressor` line for line), as in the export. Rebuilt only when the settings change (an IIR
 * filter's coefficients are fixed).
 */
export class VoiceChain {
  readonly input: GainNode;
  private readonly tap: AnalyserNode;
  private readonly buf: Float32Array<ArrayBuffer>;
  private nodes: AudioNode[] = [];
  private key = '';

  constructor(private readonly ctx: AudioContext, private readonly output: AudioNode) {
    this.input = ctx.createGain();
    this.tap = ctx.createAnalyser();
    this.tap.fftSize = 2048;
    this.buf = new Float32Array(this.tap.fftSize);
    this.input.connect(this.tap);
    this.input.connect(output);
  }

  /** Applies a person's settings; `worklet`: the gate and compressor processors are loaded (until then they wait). */
  set(fx: VoiceFx | undefined, worklet: boolean, mix?: PersonMix): void {
    const use = hasVoiceFx(fx) ? fx : undefined;
    const own = hasMixFx(mix) ? mix : undefined;
    const key = `${JSON.stringify(use ?? {})}|${JSON.stringify(own ?? {})}|${worklet}`;
    if (key === this.key) return;
    this.key = key;
    this.input.disconnect();
    for (const n of this.nodes) n.disconnect();
    this.nodes = [];
    let at: AudioNode = this.input;
    for (const { b, a } of eqCoeffs(use?.eq, this.ctx.sampleRate)) {
      const node = this.ctx.createIIRFilter(b, a);
      at.connect(node);
      this.nodes.push(node);
      at = node;
    }
    at.connect(this.tap);
    if (use && typeof use.gate === 'number' && worklet) {
      const gate = new AudioWorkletNode(this.ctx, 'cue-gate', { numberOfInputs: 1, numberOfOutputs: 1, processorOptions: gateParams(use.gate) });
      at.connect(gate);
      this.nodes.push(gate);
      at = gate;
    }
    at = this.mixNodes(at, own, worklet);
    at.connect(this.output);
  }

  /** The person's mix EQ and compressor after `from`; returns the last node. */
  private mixNodes(from: AudioNode, mix: PersonMix | undefined, worklet: boolean): AudioNode {
    let at = from;
    for (const { b, a } of mixEqCoeffs(mix?.eq, this.ctx.sampleRate)) {
      const node = this.ctx.createIIRFilter(b, a);
      at.connect(node);
      this.nodes.push(node);
      at = node;
    }
    if (mix?.comp && worklet) {
      const comp = new AudioWorkletNode(this.ctx, 'cue-comp', { numberOfInputs: 1, numberOfOutputs: 1, processorOptions: COMP[mix.comp] });
      at.connect(comp);
      this.nodes.push(comp);
      at = comp;
    }
    return at;
  }

  /** The RMS level, dBFS, of the last ~43 ms the gate saw (after the EQ). */
  level(): number {
    this.tap.getFloatTimeDomainData(this.buf);
    let s = 0;
    for (let i = 0; i < this.buf.length; i++) s += this.buf[i] * this.buf[i];
    const ms = s / this.buf.length;
    return ms > 0 ? 10 * Math.log10(ms) : -Infinity;
  }

  destroy(): void {
    this.input.disconnect();
    this.tap.disconnect();
    for (const n of this.nodes) n.disconnect();
    this.nodes = [];
  }
}
