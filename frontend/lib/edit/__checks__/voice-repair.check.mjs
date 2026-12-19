// Run: node --experimental-strip-types lib/edit/__checks__/voice-repair.check.mjs
// A person's voice repair (lib/edit/voiceRepair.ts): the backend's copy is the same code; the preview's
// de-esser and echo reduction equal ffmpeg run with the export's own filter string, sample by sample,
// mono and stereo, at several amounts (in blocks of 128, as the audio thread runs them, through the
// worklet module itself); both treat a quiet and a loud voice alike (level-free); amounts are cleaned
// as stored and absent tools add nothing to the export's filters. Needs ffmpeg.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const R = await import('../voiceRepair.ts');
const V = await import('../voiceFx.ts');
const { FX_WORKLET_SOURCE } = await import('../player/fxWorklet.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const SR = 48000;
// Each render takes well under a second; a stuck ffmpeg fails the check with its graph instead of holding the run
// (reported to hang under load; not reproduced with 80 of these graphs run 10 at a time).
// -nostdin: ffmpeg never waits on a terminal or an open pipe for keys.
const ff = (args) => {
  try { return execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', ...args], { maxBuffer: 1 << 28, timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { throw new Error(`ffmpeg ${e.signal ? `stopped after 120 s (${e.signal})` : 'failed'}: ${args.join(' ').slice(0, 300)}`); }
};
const f64 = (b) => new Float64Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));

// ---- the backend's copy is the same code (below its header comment)
const body = (f) => { const s = fs.readFileSync(new URL(f, import.meta.url), 'utf8'); return s.slice(s.indexOf('\n */\n')); };
t('backend utils/voiceRepair.ts is the same code', body('../voiceRepair.ts') === body('../../../../backend/src/utils/voiceRepair.ts'));

// ---- the worklet module: cue-repair runs the functions below
const processors = {};
new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', FX_WORKLET_SOURCE)(class {}, (name, cls) => { processors[name] = cls; }, SR);
t('the worklet module registers cue-repair', typeof processors['cue-repair'] === 'function');

/** The preview: the cue-repair processor, fed 128-sample blocks of float32 (what the audio thread sees). */
function preview(chs, kind, amount) {
  const opts = kind === 'deess' ? { kind, ...R.deessOptions(amount, SR) } : { kind, ...R.dereverbOptions(amount, SR) };
  const node = new processors['cue-repair']({ processorOptions: opts });
  const n = chs[0].length;
  const out = chs.map(() => new Float32Array(n));
  for (let i = 0; i < n; i += 128) {
    const e = Math.min(n, i + 128);
    const input = chs.map((c) => Float32Array.from(c.subarray(i, e)));
    const output = chs.map(() => new Float32Array(e - i));
    node.process([input], [output]);
    output.forEach((o, k) => out[k].set(o, i));
  }
  return out;
}
const filterOf = (kind, amount) => (kind === 'deess' ? R.deessFilter(amount, SR) : R.dereverbFilter(amount, SR));
const render = (graph, channels, af = '') => f64(ff(['-filter_complex', `${graph},aformat=sample_fmts=dbl${af ? `,${af}` : ''}`, '-f', 'f64le', '-ac', String(channels), '-']));
const split = (inter, channels) => Array.from({ length: channels }, (_, k) => Float64Array.from({ length: inter.length / channels }, (_, i) => inter[i * channels + k]));

const WORDS = (gain) => `aevalsrc='${gain}*(0.12*sin(2*PI*180*t)+0.06*sin(2*PI*540*t)+0.03*sin(2*PI*1500*t))*lt(mod(t\\,1)\\,0.4)':s=${SR}:d=3`;
const SIB = (gain) => `${WORDS(gain)}[w];anoisesrc=color=white:seed=5:amplitude=${0.3 * gain}:sample_rate=${SR}:duration=3,highpass=f=6000,volume='lt(mod(t\\,1)\\,0.6)*gte(mod(t\\,1)\\,0.5)':eval=frame[s];[w][s]amix=inputs=2:normalize=0`;
const taps = [23, 41, 59, 83, 107, 131, 163, 197, 239, 281, 331, 389, 449];
const ROOM = (gain) => `${WORDS(gain)},aecho=1:0.6:${taps.join('|')}:${taps.map((d) => Math.exp((-6.9 * d) / 500).toFixed(3)).join('|')}`;

// ---- preview = export
let worst = 0;
for (const [kind, graph] of [['deess', SIB(1)], ['dereverb', ROOM(1)]]) {
  for (const channels of [1, 2]) {
    const src = channels === 1 ? graph : `${graph},pan=stereo|c0=c0|c1=0.6*c0`;
    const x = split(render(src, channels), channels);
    for (const amount of [1, 40, 75, 100]) {
      const y = split(render(src, channels, filterOf(kind, amount)), channels);
      const p = preview(x, kind, amount);
      let w = 0; for (let k = 0; k < channels; k++) for (let i = 0; i < y[k].length; i++) w = Math.max(w, Math.abs(p[k][i] - y[k][i]));
      worst = Math.max(worst, w);
    }
  }
}
t('preview = export for de-ess and room echo, mono and stereo, four amounts (max sample difference)', worst < 1e-5, worst.toExponential(2));

// ---- level-free: a voice 12 dB quieter is treated the same (change within 1 to 2 dB)
const rms = (s, a, b) => { let v = 0; for (let i = Math.round(a * SR); i < Math.round(b * SR); i++) v += s[i] * s[i]; return 10 * Math.log10(v / ((b - a) * SR) + 1e-30); };
const change = (graph, kind, a, b) => { const x = render(graph, 1); const y = render(graph, 1, filterOf(kind, 60)); return (rms(y, 1 + a, 1 + b) - rms(x, 1 + a, 1 + b) + rms(y, 2 + a, 2 + b) - rms(x, 2 + a, 2 + b)) / 2; };
const deLoud = change(SIB(1), 'deess', 0.51, 0.59);
const deQuiet = change(SIB(0.25), 'deess', 0.51, 0.59);
t('de-ess takes about the same off a quiet and a loud voice (within 2 dB; the -50 dBFS floor holds back an S out of silence a little)', Math.abs(deLoud - deQuiet) < 2, `${deLoud.toFixed(1)} / ${deQuiet.toFixed(1)} dB`);
const rvLoud = change(ROOM(1), 'dereverb', 0.5, 0.7);
const rvQuiet = change(ROOM(0.25), 'dereverb', 0.5, 0.7);
t('room echo takes the same off a quiet and a loud voice', Math.abs(rvLoud - rvQuiet) < 1, `${rvLoud.toFixed(1)} / ${rvQuiet.toFixed(1)} dB`);

// ---- stored settings and the export's filters
t('amounts kept as whole numbers 1..100, 0 and junk dropped', JSON.stringify(V.sanitizeVoice({ deess: 40.4, dereverb: 0, declick: 900, extra: 1 })) === '{"deess":40,"declick":100}');
t('a clean-up strength alone is kept but changes no filter', JSON.stringify(V.sanitizeVoice({ clean: 64 })) === '{"clean":60}' && !V.hasVoiceFx({ clean: 60 }) && V.voiceFilter({ clean: 60 }, SR) === '');
const before = V.voiceFilter({ eq: 'warm', gate: -40 }, SR);
t('without repair the filter has no repair pieces', !/adeclick|sidechain|asplit|amultiply/.test(before) && before.startsWith('biquad=') && before.includes(',agate='));
t('each tool adds its piece only when on', V.voiceFilter({ deess: 30 }, SR).includes('sidechaincompress') && V.voiceFilter({ dereverb: 30 }, SR).includes('sidechaingate') && V.voiceFilter({ declick: 30 }, SR).startsWith('adeclick='));
t('mouth clicks: never below threshold 2 (adeclick slows to slower than real time under it)', R.declickParams(100).threshold === 2 && R.declickParams(1).threshold <= 3);

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
