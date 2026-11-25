// Run: node --experimental-strip-types lib/edit/__checks__/voice-fx.check.mjs
// A person's voice EQ and noise gate (lib/edit/voiceFx.ts): the preview's maths against ffmpeg itself
// with the export's exact filter string (every preset, with and without the gate, sample by sample);
// the backend's copy is the same code; each preset does what its name says (response at chosen
// frequencies); the gate turns the room down between words, keeps a word's tail for its release, and
// opens fast; stored settings are cleaned; the worklet module parses and registers. Needs ffmpeg.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const V = await import('../voiceFx.ts');
const { FX_WORKLET_SOURCE } = await import('../player/fxWorklet.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const SR = 48000;
const ff = (args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], { maxBuffer: 1 << 28 });
const f64 = (b) => new Float64Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));

// ---- the backend's copy is the same code (apart from its header)
const body = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8').split('\n').slice(22).join('\n');
t('backend utils/voiceFx.ts is the same code', body('../voiceFx.ts') === body('../../../../backend/src/utils/voiceFx.ts'));

// ---- the preview's maths = ffmpeg's, with the export's filter string
function preview(x, fx) {
  const ch = new Float64Array(x);
  // IIRFilterNode runs a direct form I biquad per band in double precision, like ffmpeg biquad r=f64.
  for (const { b, a } of V.eqCoeffs(fx.eq, SR)) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < ch.length; i++) { const v = ch[i]; const o = b[0] * v + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2; x2 = x1; x1 = v; y2 = y1; y1 = o; ch[i] = o; }
  }
  const out = new Float32Array(ch);
  const gains = new Float32Array(out.length);
  if (typeof fx.gate === 'number') {
    const p = V.gateParams(fx.gate);
    const run = V.createGate(SR, p.threshold, p.ratio, p.attackMs, p.releaseMs, p.knee, p.range);
    // In blocks of 128, as the audio thread runs it.
    for (let i = 0; i < out.length; i += 128) { const e = Math.min(out.length, i + 128); run([out.subarray(i, e)], e - i, gains.subarray(i, e)); }
  } else gains.fill(1);
  return { out, gains };
}
const exported = (src, fx) => f64(ff(['-f', 'lavfi', '-i', src, '-af', `aformat=sample_fmts=dbl,${V.voiceFilter(fx, SR)}`, '-f', 'f64le', '-ac', '1', '-']));
const raw = (src) => f64(ff(['-f', 'lavfi', '-i', src, '-f', 'f64le', '-ac', '1', '-']));
// Speech-like bursts (a 220 Hz tone with harmonics, 0.5 s on, 0.5 s off) over room noise and 50 Hz hum.
const speech = `aevalsrc='(0.25*sin(2*PI*220*t)+0.08*sin(2*PI*660*t)+0.04*sin(2*PI*3300*t))*lt(mod(t\\,1)\\,0.5)+0.004*sin(2*PI*50*t)':s=${SR}:d=3`;
// Room noise for the gate: broadband (hum is the EQ's job, ahead of the gate).
const words = `aevalsrc='(0.25*sin(2*PI*220*t)+0.08*sin(2*PI*660*t)+0.04*sin(2*PI*3300*t))*lt(mod(t\\,1)\\,0.5)':s=${SR}:d=3`;
const noisy = `${words}[a];anoisesrc=color=pink:seed=3:amplitude=0.05:sample_rate=${SR}:duration=3[n];[a][n]amix=inputs=2:normalize=0`;
const x = raw(speech);
let worstAll = 0;
for (const fx of [...V.VOICE_EQS.map((eq) => ({ eq })), { gate: -40 }, ...V.VOICE_EQS.map((eq) => ({ eq, gate: -45 }))]) {
  const y = exported(speech, fx);
  const { out } = preview(x, fx);
  let worst = 0;
  for (let i = 0; i < y.length; i++) worst = Math.max(worst, Math.abs(out[i] - y[i]));
  worstAll = Math.max(worstAll, worst);
}
t('preview = export for every preset, gate and both (max sample difference)', worstAll < 1e-5, worstAll.toExponential(2));

// ---- each preset does what it says (response of its bands)
const at = (eq, f) => V.responseDb(V.eqCoeffs(eq, SR), f, SR);
t('Voice boost: rumble cut, presence up', at('boost', 40) < -10 && at('boost', 3000) > 3 && Math.abs(at('boost', 1000)) < 1.5, `40 Hz ${at('boost', 40).toFixed(1)}, 1 kHz ${at('boost', 1000).toFixed(1)}, 3 kHz ${at('boost', 3000).toFixed(1)} dB`);
t('Warm: lows up, highs down', at('warm', 120) > 2 && at('warm', 12000) < -1.5, `120 Hz ${at('warm', 120).toFixed(1)}, 12 kHz ${at('warm', 12000).toFixed(1)} dB`);
t('Bright: highs up, mud down', at('bright', 10000) > 3 && at('bright', 300) < -1.5, `10 kHz ${at('bright', 10000).toFixed(1)}, 300 Hz ${at('bright', 300).toFixed(1)} dB`);
const notches = (eq, f) => [1, 2, 3, 4].every((k) => at(eq, f * k) < -40);
t('Hum removal 50/60 Hz: deep notches on the hum and three harmonics', notches('hum50', 50) && notches('hum60', 60), `50 Hz ${at('hum50', 50).toFixed(0)} dB`);
t('Hum removal leaves the voice alone (220 Hz, 1 kHz within 0.5 dB)', Math.abs(at('hum50', 220)) < 0.5 && Math.abs(at('hum60', 1000)) < 0.5, `${at('hum50', 220).toFixed(2)} dB`);
t('the response is the same at 44.1 kHz (a browser may run at it)', Math.abs(V.responseDb(V.eqCoeffs('boost', 44100), 3000, 44100) - at('boost', 3000)) < 0.05);

// Measured on real sound through ffmpeg: the 50 Hz hum before and after Hum removal.
const band = (sig, f) => { let re = 0, im = 0; for (let i = SR; i < 2 * SR; i++) { re += sig[i] * Math.cos(2 * Math.PI * f * i / SR); im += sig[i] * Math.sin(2 * Math.PI * f * i / SR); } return 20 * Math.log10(Math.hypot(re, im) * 2 / SR + 1e-12); };
const dehum = exported(speech, { eq: 'hum50' });
t('hum at 50 Hz down by more than 30 dB in the exported sound', band(x, 50) - band(dehum, 50) > 30, `${band(x, 50).toFixed(1)} -> ${band(dehum, 50).toFixed(1)} dB`);
t('the voice at 220 Hz kept (within 0.5 dB)', Math.abs(band(x, 220) - band(dehum, 220)) < 0.5);

// ---- the gate on speech over room noise
const nx = f64(ff(['-filter_complex', noisy, '-f', 'f64le', '-ac', '1', '-']));
const rms = (s, a, b) => { let v = 0; for (let i = Math.round(a * SR); i < Math.round(b * SR); i++) v += s[i] * s[i]; return 10 * Math.log10(v / ((b - a) * SR) + 1e-20); };
// The threshold set 10 dB over the room, as the level bar under the slider invites.
const room = rms(nx, 1.75, 1.95);
const gated = f64(ff(['-filter_complex', `${noisy},aformat=sample_fmts=dbl,${V.voiceFilter({ gate: Math.round(room + 10) }, SR)}`, '-f', 'f64le', '-ac', '1', '-']));
const gap = room - rms(gated, 1.75, 1.95);
t('room noise between words turned down by about the range (30 dB)', gap > 25, `room ${room.toFixed(1)} dBFS, threshold ${Math.round(room + 10)}, down ${gap.toFixed(1)} dB`);
const near = room - rms(f64(ff(['-filter_complex', `${noisy},aformat=sample_fmts=dbl,${V.voiceFilter({ gate: Math.round(room + 6) }, SR)}`, '-f', 'f64le', '-ac', '1', '-'])), 1.75, 1.95);
t('a threshold 6 dB over the room still takes 10 dB or more off', near > 10, `${near.toFixed(1)} dB`);
t('words pass untouched (within 0.2 dB)', Math.abs(rms(nx, 1.1, 1.45) - rms(gated, 1.1, 1.45)) < 0.2);
// A burst's tail: the first 40 ms after it stops are still mostly open (release keeps word endings).
const { gains } = preview(raw(`aevalsrc='0.2*sin(2*PI*300*t)*lt(t\\,0.5)':s=${SR}:d=1.2`), { gate: -40 });
t('20 ms after a word ends the gate is still open (tail kept)', gains[Math.round(0.52 * SR)] > 0.9, gains[Math.round(0.52 * SR)].toFixed(3));
const shut = gains.findIndex((g, i) => i > 0.5 * SR && g < 0.1);
t('it closes within the release (about 0.3 s after a -14 dB word stops)', shut > 0 && (shut / SR - 0.5) < 0.35, `${((shut / SR) - 0.5).toFixed(3)} s`);
const { gains: opening } = preview(raw(`aevalsrc='0.2*sin(2*PI*300*t)*gte(t\\,0.5)':s=${SR}:d=1`), { gate: -40 });
const open = opening.findIndex((g, i) => i > 0.5 * SR && g > 0.9);
t('it opens within 5 ms of a word starting (no clipped first consonant)', open > 0 && (open / SR - 0.5) < 0.005, `${((open / SR - 0.5) * 1000).toFixed(2)} ms`);

// ---- stored settings
t('a known preset and a threshold are kept', JSON.stringify(V.sanitizeVoice({ eq: 'warm', gate: -45.04 })) === '{"eq":"warm","gate":-45}');
t('threshold held to -70..-20 dB', V.sanitizeVoice({ gate: -200 }).gate === -70 && V.sanitizeVoice({ gate: 5 }).gate === -20);
t('unknown presets, junk and empty settings are dropped', V.sanitizeVoice({ eq: 'loud' }) === undefined && V.sanitizeVoice('x') === undefined && V.sanitizeVoice({}) === undefined);
t('the export does nothing for no settings', V.voiceFilter(undefined, SR) === '' && V.voiceFilter({}, SR) === '');

// ---- the worklet module
const registered = [];
new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', FX_WORKLET_SOURCE)(class {}, (name) => registered.push(name), SR);
t('the worklet module parses and registers cue-gate, cue-comp, cue-meter and cue-repair', registered.join(',') === 'cue-gate,cue-comp,cue-meter,cue-repair');

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
