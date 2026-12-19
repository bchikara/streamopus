// Run: node --experimental-strip-types lib/edit/__checks__/meter.check.mjs
// The mix meter's maths (lib/edit/loudness.ts): K-weighting equals the BS.1770 coefficients at 48 kHz;
// a 1 kHz stereo sine at -23 dBFS reads -23.0 LUFS (EBU Tech 3341 case 1) momentary and short-term;
// pink noise reads what ffmpeg's ebur128 (the export's loudness measure) reads, short-term over 3 s and
// momentary; peaks and the clip flag; the reading comes every 100 ms. Needs ffmpeg.
import { execFileSync } from 'node:child_process';
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const L = await import('../loudness.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const SR = 48000;

// ---- K-weighting at 48 kHz (ITU-R BS.1770-4, table 1 and 2)
const [shelf, hp] = L.kWeighting(SR);
const near = (a, b, e) => a.every((v, i) => Math.abs(v - b[i]) < e);
t('shelf stage = BS.1770 at 48 kHz', near(shelf.b, [1.53512485958697, -2.69169618940638, 1.19839281085285], 1e-9) && near(shelf.a, [-1.69065929318241, 0.73248077421585], 1e-9));
t('high-pass stage = BS.1770 at 48 kHz', near(hp.b, [1, -2, 1], 1e-12) && near(hp.a, [-1.99004745483398, 0.99007225036621], 1e-9));

/** Runs the meter over two channels in 128-sample blocks, as the audio thread does; every reading. */
function meter(L0, R0, sr = SR) {
  const run = L.createMeter(sr, L.kWeighting(sr));
  const out = [];
  for (let i = 0; i < L0.length; i += 128) { const e = Math.min(L0.length, i + 128); const r = run(R0 ? [L0.subarray(i, e), R0.subarray(i, e)] : [L0.subarray(i, e)], e - i); if (r) out.push({ at: e / sr, ...r }); }
  return out;
}
const sine = (f, amp, sec, sr = SR) => Float32Array.from({ length: Math.round(sec * sr) }, (_, i) => amp * Math.sin(2 * Math.PI * f * i / sr));

// ---- Tech 3341 case 1
const s = sine(1000, 10 ** (-23 / 20), 5);
const r = meter(s, s);
const last = r[r.length - 1];
t('1 kHz stereo sine at -23 dBFS: short-term -23.0 LUFS (+-0.1)', Math.abs(last.shortTerm + 23) <= 0.1, last.shortTerm.toFixed(3));
t('and momentary -23.0 LUFS (+-0.1)', Math.abs(last.momentary + 23) <= 0.1, last.momentary.toFixed(3));
t('a reading every 100 ms', r.length === 50 && Math.abs(r[1].at - r[0].at - 0.1) < 0.003, `${r.length} readings`);
const s44 = sine(1000, 10 ** (-23 / 20), 5, 44100);
const r44 = meter(s44, s44, 44100);
t('the same at 44.1 kHz (a browser may run at it)', Math.abs(r44[r44.length - 1].shortTerm + 23) <= 0.1, r44[r44.length - 1].shortTerm.toFixed(3));
t('peak of a -23 dBFS sine reads -23 dBFS', Math.abs(L.dbfs(last.peak[0]) + 23) < 0.05 && !last.clipped);
const loud = meter(sine(440, 1.2, 0.3), sine(440, 0.5, 0.3));
t('full scale or over is flagged as clipping, each channel has its own peak', loud[1].clipped && loud[1].peak[0] > 1.1 && Math.abs(loud[1].peak[1] - 0.5) < 0.01);
const quiet = meter(new Float32Array(SR), new Float32Array(SR));
t('silence reads -inf, no clip', quiet[5].shortTerm === -Infinity && !quiet[5].clipped);

// ---- against ffmpeg ebur128 on pink noise (what the export measures with)
const src = `anoisesrc=color=pink:seed=11:amplitude=0.3:sample_rate=${SR}:duration=4,aformat=channel_layouts=stereo`;
const raw = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', src, '-f', 'f32le', '-ac', '2', '-'], { maxBuffer: 1 << 26 });
const all = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
const n = all.length / 2;
const nl = new Float32Array(n); const nr = new Float32Array(n);
for (let i = 0; i < n; i++) { nl[i] = all[2 * i]; nr[i] = all[2 * i + 1]; }
const ours = meter(nl, nr);
// ebur128 prints a line per 100 ms at the verbose log level (to stderr).
const log = execFileSync('sh', ['-c', `ffmpeg -hide_banner -nostats -v verbose -f lavfi -i "${src}" -af ebur128=framelog=verbose -f null - 2>&1`], { encoding: 'utf8', maxBuffer: 1 << 24 });
const frames = [...log.matchAll(/t:\s*([\d.]+)\s+TARGET:\S+\s+LUFS\s+M:\s*(-?[\d.]+)\s+S:\s*(-?[\d.]+)/g)].map((m) => ({ at: Number(m[1]), m: Number(m[2]), s: Number(m[3]) }));
const pick = (sec) => frames.find((f) => Math.abs(f.at - sec) < 0.051);
const ff35 = pick(3.5);
const our35 = ours.find((x) => Math.abs(x.at - 3.5) < 0.003);
t('pink noise, short-term over 3 s: the meter reads what ffmpeg ebur128 reads (within 0.2 LU)', ff35 && our35 && Math.abs(ff35.s - our35.shortTerm) <= 0.2, ff35 && our35 ? `ffmpeg ${ff35.s}, meter ${our35.shortTerm.toFixed(2)}` : 'no frame');
t('and momentary over 400 ms (within 0.2 LU)', ff35 && our35 && Math.abs(ff35.m - our35.momentary) <= 0.2, ff35 && our35 ? `ffmpeg ${ff35.m}, meter ${our35.momentary.toFixed(2)}` : '');

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
