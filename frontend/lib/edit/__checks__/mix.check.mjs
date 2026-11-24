// Run: node --experimental-strip-types lib/edit/__checks__/mix.check.mjs
// A person's mix (lib/edit/mix.ts): the backend's copy is the same code; the preview's maths against
// ffmpeg itself with the export's exact filter strings: the compressor (each preset, sample by sample
// against acompressor), the ducker at a chosen depth (window by window against sidechaincompress),
// the pan law (StereoPannerNode written as ffmpeg pan); the depth lands near what was asked; the EQ
// presets do what their names say; stored settings are cleaned and defaults leave nothing behind.
// Needs ffmpeg.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const M = await import('../mix.ts');
const V = await import('../voiceFx.ts');
const { createDucker } = await import('../player/duck.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const SR = 48000;
const ff = (args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], { maxBuffer: 1 << 28 });
const f32 = (b) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
const STEREO = 'aformat=sample_fmts=fltp:channel_layouts=stereo';

// ---- the backend's copy is the same code (apart from its header)
const body = (f) => { const s = fs.readFileSync(new URL(f, import.meta.url), 'utf8'); return s.slice(s.indexOf('\n */\n') + 4); };
t('backend utils/mix.ts is the same code', body('../mix.ts') === body('../../../../backend/src/utils/mix.ts'));

// ---- the compressor: createCompressor = acompressor, each preset, on a voice-like signal that gets loud and quiet
const voiceSrc = `aevalsrc='(0.5*sin(2*PI*180*t)+0.2*sin(2*PI*900*t))*(0.15+0.85*lt(mod(t\\,1)\\,0.5))':s=${SR}:d=3`;
const mono = f32(ff(['-f', 'lavfi', '-i', voiceSrc, '-af', 'aformat=sample_fmts=flt', '-f', 'f32le', '-ac', '1', '-']));
for (const preset of M.COMP_PRESETS) {
  const viaFf = f32(ff(['-f', 'lavfi', '-i', voiceSrc, '-af', `aformat=sample_fmts=flt,${M.mixFilter({ comp: preset }, SR)}`, '-f', 'f32le', '-ac', '1', '-']));
  const c = M.COMP[preset];
  const x = new Float32Array(mono);
  const run = M.createCompressor(SR, c.threshold, c.ratio, c.attackMs, c.releaseMs, c.knee, c.makeup);
  for (let i = 0; i < x.length; i += 128) run([x.subarray(i, Math.min(x.length, i + 128))], Math.min(128, x.length - i));
  let worst = 0; for (let i = 0; i < Math.min(x.length, viaFf.length); i++) worst = Math.max(worst, Math.abs(x[i] - viaFf[i]));
  t(`compressor ${preset}: the preview matches ffmpeg acompressor sample by sample`, worst < 1e-3, `max difference ${worst.toExponential(2)}`);
}

// ---- the ducker at a chosen depth: createDucker with duckParams = sidechaincompress with duckOptions
const SEC = 6;
const speechSrc = `aevalsrc='0.3*sin(2*PI*220*t)*lt(mod(t\\,3)\\,1.5)':s=${SR}:d=${SEC}`;
const musicSrc = `anoisesrc=color=pink:seed=7:amplitude=0.2:sample_rate=${SR}:duration=${SEC}`;
const raw = (src) => f32(ff(['-f', 'lavfi', '-i', src, '-af', STEREO, '-f', 'f32le', '-ac', '2', '-']));
const music = raw(musicSrc);
const speech = raw(speechSrc);
const n = Math.min(music.length, speech.length) / 2;
const split = (x) => { const L = new Float32Array(n); const R = new Float32Array(n); for (let i = 0; i < n; i++) { L[i] = x[2 * i]; R[i] = x[2 * i + 1]; } return [L, R]; };
const [mL, mR] = split(music); const [kL, kR] = split(speech);
const db = (x, a, b) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return 10 * Math.log10(s / (b - a) + 1e-20); };
for (const depth of [6, 12, 18]) {
  const ducked = f32(ff(['-f', 'lavfi', '-i', musicSrc, '-f', 'lavfi', '-i', speechSrc, '-filter_complex', `[0]${STEREO}[m];[1]${STEREO}[k];[m][k]sidechaincompress=${M.duckOptions(depth)}`, '-f', 'f32le', '-ac', '2', '-']));
  const [fL] = split(ducked);
  const p = M.duckParams(depth);
  const run = createDucker(SR, p.threshold, p.ratio, p.attackMs, p.releaseMs, p.knee, p.levelSc, p.mix);
  const oL = new Float32Array(n); const oR = new Float32Array(n);
  for (let i = 0; i < n; i += 128) { const e = Math.min(n, i + 128); run(mL.subarray(i, e), mR.subarray(i, e), kL.subarray(i, e), kR.subarray(i, e), oL.subarray(i, e), oR.subarray(i, e), e - i); }
  const W = SR / 20;
  const m = Math.min(n, ducked.length / 2);
  let worst = 0; for (let a = 0; a + W <= m; a += W) worst = Math.max(worst, Math.abs(db(oL, a, a + W) - db(fL, a, a + W)));
  t(`ducking ${depth} dB: the preview lowers the music as ffmpeg does, in every 50 ms window`, worst < 0.2, `worst ${worst.toExponential(2)} dB`);
  // Under the speech (after the attack), music against the music alone.
  const under = db(fL, Math.round(0.5 * SR), Math.round(1.4 * SR)) - db(mL, Math.round(0.5 * SR), Math.round(1.4 * SR));
  t(`ducking ${depth} dB: the music goes down by about that much under speech`, Math.abs(-under - depth) < 2, `${under.toFixed(1)} dB`);
}
t('automatic ducking is written exactly as before', M.duckOptions(undefined) === 'threshold=0.02:ratio=8:attack=40:release=600');

// ---- pan: the StereoPannerNode law = ffmpeg pan with the export's string
const stereo = `aevalsrc='0.3*sin(2*PI*440*t)|0.2*sin(2*PI*660*t)':s=${SR}:d=0.2`;
const inS = f32(ff(['-f', 'lavfi', '-i', stereo, '-f', 'f32le', '-ac', '2', '-']));
for (const pan of [-1, -0.4, 0.3, 1]) {
  const out = f32(ff(['-f', 'lavfi', '-i', stereo, '-af', M.panFilter(pan), '-f', 'f32le', '-ac', '2', '-']));
  const g = M.panGains(pan);
  let worst = 0;
  for (let i = 0; i < inS.length / 2; i++) {
    const L = inS[2 * i]; const R = inS[2 * i + 1];
    worst = Math.max(worst, Math.abs(out[2 * i] - (g.ll * L + g.rl * R)), Math.abs(out[2 * i + 1] - (g.lr * L + g.rr * R)));
  }
  t(`pan ${pan}: ffmpeg pan applies the StereoPannerNode gains`, worst < 1e-5, `max difference ${worst.toExponential(2)}`);
}
const centre = M.panGains(0);
t('pan centre leaves the sound as it is', M.panFilter(0) === '' && M.panFilter(undefined) === '' && centre.ll === 1 && centre.rr === 1 && centre.lr === 0 && Math.abs(centre.rl) < 1e-12);

// ---- the EQ presets do what their names say
const resp = (eq, f) => V.responseDb(M.mixEqCoeffs(eq, SR), f, SR);
t('Warm voice: fuller lows, softer top', resp(M.MIX_EQ_PRESETS.warm.eq, 80) > 2 && resp(M.MIX_EQ_PRESETS.warm.eq, 10000) < -1);
t('Clear voice: less boom, more presence', resp(M.MIX_EQ_PRESETS.clear.eq, 80) < -1 && resp(M.MIX_EQ_PRESETS.clear.eq, 2000) > 2);
t('Reduce rumble: lows down a lot, speech band untouched', resp(M.MIX_EQ_PRESETS.rumble.eq, 50) < -8 && Math.abs(resp(M.MIX_EQ_PRESETS.rumble.eq, 1500)) < 0.5);
t('+12 dB low band: about +12 dB at 40 Hz', Math.abs(resp({ low: 12 }, 40) - 12) < 1);
t('a preset is recognised by its numbers', M.eqPresetOf({ low: -10 }) === 'rumble' && M.eqPresetOf({ low: 1 }) === null && M.eqPresetOf(undefined) === null);

// ---- stored settings
t('kept and rounded', JSON.stringify(M.sanitizeMix({ pan: -0.444, eq: { low: 3.3, mid: 0, high: 40 }, comp: 'light', x: 1 })) === '{"pan":-0.44,"eq":{"low":3.5,"high":12},"comp":"light"}');
t('defaults leave nothing behind', M.sanitizeMix({ pan: 0, eq: { low: 0 } }) === undefined && M.sanitizeMix('x') === undefined && M.sanitizeMix({ comp: 'loud' }) === undefined);
t('the export does nothing for no settings', M.mixFilter(undefined, SR) === '' && M.mixFilter({ pan: 0.5 }, SR) === '' && !M.hasMixFx({ pan: 0.5 }));
t('duck depth held to 3..24 whole dB', M.sanitizeDuckDb(30) === 24 && M.sanitizeDuckDb(1) === 3 && M.sanitizeDuckDb(9.4) === 9 && M.sanitizeDuckDb('9') === undefined);

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
