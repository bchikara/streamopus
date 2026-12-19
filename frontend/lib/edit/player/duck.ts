/**
 * Ducking and channel handling for the editor's preview, written to sound
 * the same as the export (backend/src/services/export/planAudio.ts):
 *
 * - "Lower under speech": the export runs the sounds marked `duck` through
 *   ffmpeg's sidechaincompress keyed by the people's mix, with
 *   threshold=0.02:ratio=8:attack=40:release=600 and ffmpeg's defaults for
 *   the rest (knee 2.82843, RMS detection, channels averaged, makeup 1).
 *   `createDucker` is that filter's gain computer line for line (ffmpeg
 *   libavfilter/af_sidechaincompress.c), so the preview ducks by the same
 *   amount at the same moments. A chosen depth (lib/edit/mix.ts duckParams)
 *   adds ffmpeg's `level_sc` and `mix`; the engine sends those settings to
 *   the worklet's port and it starts again with them.
 * - Mono files: the export makes every input stereo with ffmpeg's aformat,
 *   which puts a mono signal in both channels at -3 dB (1/sqrt 2). Web Audio
 *   copies it at full level, which would make mono voices and sounds 3 dB
 *   louder in the preview and key the ducking 3 dB harder. The `cue-upmix`
 *   processor does what ffmpeg does.
 * Both run in one AudioWorklet module, loaded from WORKLET_SOURCE.
 * Checked against ffmpeg itself by lib/edit/__checks__/duck.check.mjs.
 */

export const DUCK = { threshold: 0.02, ratio: 8, attackMs: 40, releaseMs: 600, knee: 2.82843 } as const;

/**
 * The compressor's per-sample loop for one stereo block: `sL/sR` are the
 * sounds being lowered, `kL/kR` the speech that lowers them. Writes the
 * lowered sound to `oL/oR`, and each sample's gain to `gains` when given.
 * Self-contained (no imports, no outer names) because its source text is
 * also sent to the audio thread.
 */
export function createDucker(sampleRate: number, threshold: number, ratio: number, attackMs: number, releaseMs: number, knee: number, levelSc = 1, mix = 1) {
  const thres = Math.log(threshold);
  const linKneeStart = threshold / Math.sqrt(knee);
  const adjKneeStart = linKneeStart * linKneeStart;
  const kneeStart = Math.log(linKneeStart);
  const kneeStop = Math.log(threshold * Math.sqrt(knee));
  const attackCoeff = Math.min(1, 1 / ((attackMs * sampleRate) / 4000));
  const releaseCoeff = Math.min(1, 1 / ((releaseMs * sampleRate) / 4000));
  let linSlope = 0;
  const hermite = (x: number, x0: number, x1: number, p0: number, p1: number, m0: number, m1: number) => {
    const width = x1 - x0;
    const t = (x - x0) / width;
    const mm0 = m0 * width;
    const mm1 = m1 * width;
    const ct2 = -3 * p0 - 2 * mm0 + 3 * p1 - mm1;
    const ct3 = 2 * p0 + mm0 - 2 * p1 + mm1;
    return ct3 * t * t * t + ct2 * t * t + mm0 * t + p0;
  };
  const outputGain = (level: number) => {
    const slope = Math.log(level) * 0.5;
    let gain = (slope - thres) / ratio + thres;
    if (knee > 1 && slope < kneeStop) gain = hermite(slope, kneeStart, kneeStop, kneeStart, (kneeStop - thres) / ratio + thres, 1, 1 / ratio);
    return Math.exp(gain - slope);
  };
  return (sL: Float32Array, sR: Float32Array, kL: Float32Array, kR: Float32Array, oL: Float32Array, oR: Float32Array, n: number, gains?: Float32Array) => {
    for (let i = 0; i < n; i++) {
      let level = ((Math.abs(kL[i]) + Math.abs(kR[i])) / 2) * levelSc;
      level *= level;
      linSlope += (level - linSlope) * (level > linSlope ? attackCoeff : releaseCoeff);
      const g = (linSlope > 0 && linSlope > adjKneeStart ? outputGain(linSlope) : 1) * mix + (1 - mix);
      oL[i] = sL[i] * g;
      oR[i] = sR[i] * g;
      if (gains) gains[i] = g;
    }
  };
}

/** Puts one input on two output channels the way ffmpeg's aformat does: mono at -3 dB in both, stereo as it is, more channels as their first two. */
export function upmixLikeFfmpeg(input: Float32Array[], oL: Float32Array, oR: Float32Array): void {
  if (input.length === 0) { oL.fill(0); oR.fill(0); return; }
  if (input.length === 1) {
    const m = input[0];
    for (let i = 0; i < m.length; i++) { const v = m[i] * Math.SQRT1_2; oL[i] = v; oR[i] = v; }
    return;
  }
  oL.set(input[0]);
  oR.set(input[1]);
}

/** The AudioWorklet module: `cue-duck` (2 inputs: sound, speech) and `cue-upmix`. */
export const WORKLET_SOURCE = `
const createDucker = ${createDucker.toString()};
const upmix = ${upmixLikeFfmpeg.toString()};
const P = ${JSON.stringify(DUCK)};
class CueDuck extends AudioWorkletProcessor {
  constructor() {
    super();
    this.run = createDucker(sampleRate, P.threshold, P.ratio, P.attackMs, P.releaseMs, P.knee);
    this.port.onmessage = (e) => { const q = e.data; this.run = createDucker(sampleRate, q.threshold, q.ratio, q.attackMs, q.releaseMs, q.knee, q.levelSc, q.mix); };
    this.sL = new Float32Array(128); this.sR = new Float32Array(128); this.kL = new Float32Array(128); this.kR = new Float32Array(128); }
  process(inputs, outputs) {
    const out = outputs[0];
    const n = out[0].length;
    if (this.sL.length !== n) { this.sL = new Float32Array(n); this.sR = new Float32Array(n); this.kL = new Float32Array(n); this.kR = new Float32Array(n); }
    upmix(inputs[0] || [], this.sL, this.sR);
    upmix(inputs[1] || [], this.kL, this.kR);
    this.run(this.sL, this.sR, this.kL, this.kR, out[0], out[1] || out[0], n);
    return true;
  }
}
class CueUpmix extends AudioWorkletProcessor {
  process(inputs, outputs) { const out = outputs[0]; upmix(inputs[0] || [], out[0], out[1] || out[0]); return true; }
}
registerProcessor('cue-duck', CueDuck);
registerProcessor('cue-upmix', CueUpmix);
`;
