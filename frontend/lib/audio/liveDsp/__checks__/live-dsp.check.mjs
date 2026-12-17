// Run: node --experimental-strip-types lib/audio/liveDsp/__checks__/live-dsp.check.mjs
// Live mic processing (lib/audio/liveDsp): stored settings are cleaned; the chain rules (gate never with the
// browser's noise suppression, low-CPU mode drops gate/de-ess/pitch, everything off = bypass, the compressor
// turns the browser's auto volume off); and the worklet module itself, run in a stand-in audio thread: the gate
// turns low noise between words down by about 30 dB and keeps a tone, the limiter holds every sample under
// -1 dBFS, the meter reports reduction, the pitch shifter moves a tone up and down by the preset's ratio.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const S = await import('../settings.ts');
const FX = await import('../voiceEffects.ts');
const { LIVE_WORKLET_SOURCE } = await import('../worklet.ts');
const { gateParams } = await import('../../../edit/voiceFx.ts');
const { COMP } = await import('../../../edit/mix.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const SR = 48000;
const full = { worklet: true, cores: 8 };

// ---- settings
const r = S.readLiveDsp({ on: true, gateDb: -5, comp: 'huge', eq: 'warmth', extra: 1 });
t('stored settings are cleaned', r.on && r.gateDb === -20 && r.comp === 'light' && r.eq === 'warmth' && !('extra' in r));
t('nothing stored = default (off)', S.readLiveDsp(null).on === false);
const on = { ...S.LIVE_DSP_DEFAULT, on: true, deess: true, eq: 'clarity' };
t('all off = bypass', S.planChain(S.LIVE_DSP_DEFAULT, 'none', { noiseSuppression: false }, full).mode === 'bypass');
const withNs = S.planChain(on, 'none', { noiseSuppression: true }, full);
t('no gate while the browser suppresses noise', withNs.gateDb === null && withNs.notes.includes('gate-needs-ns-off'));
const noNs = S.planChain(on, 'none', { noiseSuppression: false }, full);
t('the gate runs with noise suppression off', noNs.gateDb === S.LIVE_DSP_DEFAULT.gateDb && noNs.mode === 'full' && noNs.eq === 'boost' && noNs.deess);
const lite = S.planChain(on, 'higher', { noiseSuppression: false }, { worklet: true, cores: 2 });
t('auto low-CPU on a 2-core machine: no gate, de-ess or pitch', lite.mode === 'lite' && lite.gateDb === null && !lite.deess && lite.fx === 'none' && lite.comp === 'light' && lite.limiter);
t('no AudioWorklet = low-CPU', S.planChain(on, 'robot', { noiseSuppression: false }, { worklet: false, cores: 8 }).mode === 'lite');
t('an effect alone runs the chain', S.planChain(S.LIVE_DSP_DEFAULT, 'radio', { noiseSuppression: true }, full).mode === 'full');
t('the compressor turns the browser auto volume off', S.captureOverrides(on).autoGainControl === false && S.captureOverrides({ ...on, comp: 'off' }).autoGainControl === undefined);
t('a report says what runs', JSON.stringify(S.reportOf(noNs, on)) === JSON.stringify({ mode: 'full', gate: true, eq: 'clarity', deess: true, comp: 'light', limiter: true, fx: 'none' }));
t('the host reads it in words', S.describeReport(S.reportOf(noNs, on)) === 'Gate, voice clarity, de-ess, light compressor, limiter');
t('per-device keys', S.deviceKey('abc') !== S.deviceKey('def') && S.deviceKey('') === S.deviceKey(null));
t('only known voice effects', FX.isVoiceEffect('robot') && !FX.isVoiceEffect('clone'));

// ---- the worklet module in a stand-in audio thread
const procs = {};
class AudioWorkletProcessor { constructor() { this.port = { postMessage: (m) => { (this.posted ??= []).push(m); }, onmessage: null }; } }
new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', LIVE_WORKLET_SOURCE)(AudioWorkletProcessor, (n, c) => { procs[n] = c; }, SR);
t('the module registers both processors', typeof procs['cue-live-dsp'] === 'function' && typeof procs['cue-live-pitch'] === 'function');

function run(proc, x) {
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i += 128) {
    const o = new Float32Array(128);
    proc.process([[x.subarray(i, i + 128)]], [[o]]);
    out.set(o.subarray(0, Math.min(128, x.length - i)), i);
  }
  return out;
}
const rms = (x, a, b) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return 10 * Math.log10(s / (b - a) + 1e-30); };
const peakDb = (x) => 20 * Math.log10(x.reduce((m, v) => Math.max(m, Math.abs(v)), 0) + 1e-30);
let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 * 2 - 1; };
// 1 s tone at -12 dBFS, then 1 s of white noise at about -55 dBFS RMS.
const x = new Float32Array(SR * 2);
for (let i = 0; i < SR; i++) x[i] = 0.25 * Math.sin(2 * Math.PI * 440 * i / SR);
for (let i = SR; i < 2 * SR; i++) x[i] = 0.0031 * rnd();
const opts = (o) => ({ processorOptions: { gate: null, deess: null, comp: null, limiter: false, ceiling: 10 ** (-1 / 20), ...o } });
const gated = run(new procs['cue-live-dsp'](opts({ gate: gateParams(-40) })), x);
const noiseIn = rms(x, SR + SR / 2, 2 * SR);
const noiseOut = rms(gated, SR + SR / 2, 2 * SR);
t('the gate turns the noise between words down by 25 dB or more', noiseIn - noiseOut >= 25, `${noiseIn.toFixed(1)} -> ${noiseOut.toFixed(1)} dB`);
t('and keeps the voice', Math.abs(rms(gated, SR / 2, SR) - rms(x, SR / 2, SR)) < 0.5);

const loud = new Float32Array(SR);
for (let i = 0; i < SR; i++) loud[i] = 1.6 * Math.sin(2 * Math.PI * 220 * i / SR);
const limProc = new procs['cue-live-dsp'](opts({ limiter: true }));
const limited = run(limProc, loud);
t('the compressor and limiter keep a loud voice down', peakDb(run(new procs['cue-live-dsp'](opts({ comp: COMP.strong, limiter: true })), loud)) < -6);
t('the limiter alone holds every sample at or under -1 dBFS', peakDb(limited) <= -1 + 1e-4, `${peakDb(limited).toFixed(2)} dBFS`);
const m = limProc.posted?.at(-1);
t('the meter reports reduction and levels', m && m.grDb < -3 && m.inDb > 3 && m.outDb <= -0.99 && m.gateOpen === true, JSON.stringify(m));
limProc.port.onmessage({ data: { gate: null, deess: null, comp: null, limiter: false } });
t('settings change by message, without a new node', peakDb(run(limProc, loud)) > 3);
limProc.port.onmessage({ data: { end: true } });
t('an ended processor lets the node go', limProc.process([[new Float32Array(128)]], [[new Float32Array(128)]]) === false);

const crossings = (y) => { let c = 0; for (let i = SR / 4 + 1; i < y.length; i++) if (y[i - 1] <= 0 && y[i] > 0) c++; return c; };
const tone = new Float32Array(SR);
for (let i = 0; i < SR; i++) tone[i] = 0.3 * Math.sin(2 * Math.PI * 300 * i / SR);
const base = crossings(tone);
for (const k of ['higher', 'deeper']) {
  const y = run(new procs['cue-live-pitch']({ processorOptions: { ratio: FX.PITCH_RATIO[k] } }), tone);
  const ratio = crossings(y) / base;
  t(`pitch ${k}: about ${FX.PITCH_RATIO[k]}x`, Math.abs(ratio - FX.PITCH_RATIO[k]) < 0.06, ratio.toFixed(3));
}
const curve = FX.driveCurve(6);
t('the drive curve is odd and ends at full scale', Math.abs(curve[0] + 1) < 1e-6 && Math.abs(curve[curve.length - 1] - 1) < 1e-6);

console.log(fail ? `\n${fail} failed` : '\nall passed');
process.exit(fail ? 1 : 0);
