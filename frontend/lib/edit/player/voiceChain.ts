import { eqCoeffs, gateParams, hasVoiceFx, type VoiceFx } from '../voiceFx';

/**
 * One person's voice EQ and noise gate in the preview, between their sound and their volume: the EQ
 * bands as IIRFilterNodes with the export's own coefficients (lib/edit/voiceFx.ts; ffmpeg `biquad`
 * runs the same numbers), then the `cue-gate` worklet (ffmpeg `agate` line for line). An analyser
 * after the EQ, before the gate, gives the level the gate sees, for the People panel's level bar and
 * its threshold mark. Rebuilt only when the settings change (an IIR filter's coefficients are fixed).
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

  /** Applies a person's settings; `worklet`: the gate processor is loaded (until then the gate waits). */
  set(fx: VoiceFx | undefined, worklet: boolean): void {
    const use = hasVoiceFx(fx) ? fx : undefined;
    const key = `${JSON.stringify(use ?? {})}|${worklet && typeof use?.gate === 'number'}`;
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
    at.connect(this.output);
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
