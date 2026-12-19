import { eqCoeffs, gateParams } from '../../edit/voiceFx';
import { COMP } from '../../edit/mix';
import { deessOptions } from '../../edit/voiceRepair';
import { LIMIT_CEILING_DB, LIVE_DEESS_AMOUNT, type ChainPlan } from './settings';
import { driveCurve, PITCH_RATIO, ROBOT_HZ, SPEAKER, type VoiceEffect } from './voiceEffects';
import { LIVE_WORKLET_SOURCE, type LiveMeter } from './worklet';

/**
 * One person's live mic chain in Web Audio (order: settings.ts "THE CHAIN ORDER"):
 *   source -> voice effect -> EQ (IIR, the editor's coefficients) -> cue-live-dsp worklet (gate,
 *   de-ess, compressor, limiter) -> MediaStreamDestination.
 * Low-CPU mode swaps the worklet for native DynamicsCompressor nodes (compressor, then a limiter) and
 * runs no gate, no de-esser and no pitch. The destination (and so the output track) is made once and
 * never replaced: a device switch reconnects the source only, a settings change rebuilds the middle,
 * so the track LiveKit sends and the recorder records stays the same object for the whole call.
 */

const loaded = new WeakSet<BaseAudioContext>();
const pending = new WeakMap<BaseAudioContext, Promise<void>>();

/** Loads the worklet module once per context; resolves false when AudioWorklet is missing or fails. */
export async function loadLiveWorklet(ctx: AudioContext): Promise<boolean> {
  if (loaded.has(ctx)) return true;
  if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') return false;
  let p = pending.get(ctx);
  if (!p) {
    const url = URL.createObjectURL(new Blob([LIVE_WORKLET_SOURCE], { type: 'application/javascript' }));
    p = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    pending.set(ctx, p);
  }
  try { await p; loaded.add(ctx); return true; } catch { pending.delete(ctx); return false; }
}

const dbOf = (lin: number) => (lin > 1e-6 ? 20 * Math.log10(lin) : -120);

function peak(an: AnalyserNode, buf: Float32Array<ArrayBuffer>): number {
  an.getFloatTimeDomainData(buf);
  let p = 0;
  for (let i = 0; i < buf.length; i++) p = Math.max(p, Math.abs(buf[i]));
  return p;
}

export class LiveDspChain {
  readonly destination: MediaStreamAudioDestinationNode;
  private readonly input: GainNode;
  private source: MediaStreamAudioSourceNode | null = null;
  private nodes: AudioNode[] = [];
  private dsp: AudioWorkletNode | null = null;
  private lite: { comp: DynamicsCompressorNode; lim: DynamicsCompressorNode; inTap: AnalyserNode; outTap: AnalyserNode } | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private meter: ((m: LiveMeter) => void) | null = null;

  constructor(private readonly ctx: AudioContext, private readonly worklet: boolean) {
    this.input = ctx.createGain();
    this.destination = ctx.createMediaStreamDestination();
    this.destination.channelCount = 1;
    this.input.connect(this.destination);
  }

  get track(): MediaStreamTrack { return this.destination.stream.getAudioTracks()[0]; }

  /** Feeds the chain from a (new) mic track. */
  connectSource(track: MediaStreamTrack): void {
    this.source?.disconnect();
    this.source = this.ctx.createMediaStreamSource(new MediaStream([track]));
    this.source.connect(this.input);
  }

  onMeter(cb: ((m: LiveMeter) => void) | null): void { this.meter = cb; }

  /** Rebuilds the middle of the chain for a plan. */
  apply(plan: ChainPlan): void {
    this.input.disconnect();
    this.dropNodes();
    this.dsp?.disconnect();
    this.stopLiteMeter();
    if (plan.mode === 'bypass') { this.input.connect(this.destination); return; }
    let at: AudioNode = this.effect(this.input, plan.fx, plan.mode === 'full');
    for (const { b, a } of eqCoeffs(plan.eq ?? undefined, this.ctx.sampleRate)) at = this.add(at, this.ctx.createIIRFilter(b, a));
    at = plan.mode === 'full' && this.worklet ? this.full(at, plan) : this.liteChain(at, plan);
    at.connect(this.destination);
  }

  /** Disconnects the middle; oscillators stop and pitch processors end (they would otherwise run on). */
  private dropNodes(): void {
    for (const n of this.nodes) {
      n.disconnect();
      if (n instanceof OscillatorNode) n.stop();
      if (n instanceof AudioWorkletNode) n.port.postMessage('end');
    }
    this.nodes = [];
  }

  private add(from: AudioNode, node: AudioNode): AudioNode {
    from.connect(node);
    this.nodes.push(node);
    return node;
  }

  private effect(from: AudioNode, fx: VoiceEffect, worklet: boolean): AudioNode {
    const ctx = this.ctx;
    if ((fx === 'higher' || fx === 'deeper') && worklet && this.worklet) {
      return this.add(from, new AudioWorkletNode(ctx, 'cue-live-pitch', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { ratio: PITCH_RATIO[fx] } }));
    }
    if (fx === 'robot') {
      const ring = ctx.createGain();
      ring.gain.value = 0;
      const osc = ctx.createOscillator();
      osc.frequency.value = ROBOT_HZ;
      osc.connect(ring.gain);
      osc.start();
      this.nodes.push(osc);
      return this.add(from, ring);
    }
    if (fx === 'radio' || fx === 'megaphone') {
      const s = SPEAKER[fx];
      const filter = (type: BiquadFilterType, f: number, gain = 0) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; n.gain.value = gain; return n; };
      const shaper = ctx.createWaveShaper();
      shaper.curve = driveCurve(s.drive);
      const trim = ctx.createGain();
      trim.gain.value = s.trim;
      let at = from;
      for (const n of [filter('highpass', s.hp), filter('lowpass', s.lp), filter('peaking', s.peakHz, s.peakDb), shaper, trim]) at = this.add(at, n);
      return at;
    }
    return from;
  }

  private full(from: AudioNode, plan: ChainPlan): AudioNode {
    const sr = this.ctx.sampleRate;
    const opts = {
      gate: plan.gateDb !== null ? gateParams(plan.gateDb) : null,
      deess: plan.deess ? deessOptions(LIVE_DEESS_AMOUNT, sr) : null,
      comp: plan.comp ? COMP[plan.comp] : null,
      limiter: plan.limiter, ceiling: 10 ** (LIMIT_CEILING_DB / 20),
    };
    if (!this.dsp) {
      this.dsp = new AudioWorkletNode(this.ctx, 'cue-live-dsp', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: opts });
      this.dsp.port.onmessage = (e: MessageEvent<LiveMeter>) => this.meter?.(e.data);
    } else {
      this.dsp.port.postMessage(opts);
    }
    from.connect(this.dsp);
    return this.dsp;
  }

  private liteChain(from: AudioNode, plan: ChainPlan): AudioNode {
    const ctx = this.ctx;
    const comp = ctx.createDynamicsCompressor();
    const lim = ctx.createDynamicsCompressor();
    const makeup = ctx.createGain();
    const c = plan.comp ? COMP[plan.comp] : null;
    // No compressor = threshold at 0 dB and ratio 1: the node passes the sound through.
    comp.threshold.value = c ? dbOf(c.threshold) : 0; comp.ratio.value = c ? c.ratio : 1; comp.knee.value = 6;
    comp.attack.value = c ? c.attackMs / 1000 : 0.01; comp.release.value = c ? c.releaseMs / 1000 : 0.2;
    makeup.gain.value = c ? c.makeup : 1;
    lim.threshold.value = plan.limiter ? LIMIT_CEILING_DB : 0; lim.ratio.value = plan.limiter ? 20 : 1; lim.knee.value = 0; lim.attack.value = 0.001; lim.release.value = 0.08;
    const inTap = ctx.createAnalyser();
    const outTap = ctx.createAnalyser();
    from.connect(inTap);
    this.nodes.push(inTap);
    let at = from;
    for (const n of [comp, makeup, lim]) at = this.add(at, n);
    at.connect(outTap);
    this.nodes.push(outTap);
    this.lite = { comp, lim, inTap, outTap };
    this.startLiteMeter();
    return at;
  }

  private startLiteMeter(): void {
    const buf = new Float32Array(1024);
    this.timer = setInterval(() => {
      const l = this.lite;
      if (!l || !this.meter) return;
      this.meter({ inDb: dbOf(peak(l.inTap, buf)), outDb: dbOf(peak(l.outTap, buf)), grDb: Math.min(0, l.comp.reduction + l.lim.reduction), gateOpen: true });
    }, 100);
  }

  private stopLiteMeter(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.lite = null;
  }

  destroy(): void {
    this.stopLiteMeter();
    this.source?.disconnect();
    this.input.disconnect();
    this.dropNodes();
    this.dsp?.disconnect();
    if (this.dsp) { this.dsp.port.onmessage = null; this.dsp.port.postMessage({ end: true }); }
    this.track.stop();
  }
}
