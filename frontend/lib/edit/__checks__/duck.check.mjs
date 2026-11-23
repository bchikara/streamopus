// Run: node --experimental-strip-types lib/edit/__checks__/duck.check.mjs
// The preview's ducking and mono handling (lib/edit/player/duck.ts) against
// ffmpeg itself, with the export's exact filter settings: the same speech and
// music go through ffmpeg's sidechaincompress and through createDucker, and
// the lowered music must match within 0.2 dB in every 50 ms window (the
// research target for preview against export is 1 dB). Needs ffmpeg.
import { execFileSync } from 'node:child_process';
const { createDucker, upmixLikeFfmpeg, DUCK, WORKLET_SOURCE } = await import('../player/duck.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const SR = 48000;
const SEC = 6;
const ff = (args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], { maxBuffer: 256 * 1024 * 1024 });
const f32 = (buf) => new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));

// Speech: a voice-like tone that talks for 0.8 s and pauses 0.7 s; quieter in its second half. Music: steady pink noise.
const speechSrc = `aevalsrc='0.3*sin(2*PI*220*t)*lt(mod(t\\,1.5)\\,0.8)*if(lt(t\\,3)\\,1\\,0.35)':s=${SR}:d=${SEC}`;
const musicSrc = `anoisesrc=color=pink:seed=7:amplitude=0.2:sample_rate=${SR}:duration=${SEC}`;
const settings = `threshold=${DUCK.threshold}:ratio=${DUCK.ratio}:attack=${DUCK.attackMs}:release=${DUCK.releaseMs}`;
// Interleaved stereo float, exactly as the export's graph feeds the filter (both made stereo first).
const STEREO = 'aformat=sample_fmts=fltp:channel_layouts=stereo';
const raw = (src) => f32(ff(['-f', 'lavfi', '-i', src, '-af', STEREO, '-f', 'f32le', '-ac', '2', '-']));
const music = raw(musicSrc);
const speech = raw(speechSrc);
const ducked = f32(ff(['-f', 'lavfi', '-i', musicSrc, '-f', 'lavfi', '-i', speechSrc, '-filter_complex', `[0]${STEREO}[m];[1]${STEREO}[k];[m][k]sidechaincompress=${settings}`, '-f', 'f32le', '-ac', '2', '-']));

const n = Math.min(music.length, speech.length, ducked.length) / 2;
const split = (x) => { const L = new Float32Array(n); const R = new Float32Array(n); for (let i = 0; i < n; i++) { L[i] = x[2 * i]; R[i] = x[2 * i + 1]; } return [L, R]; };
const [mL, mR] = split(music); const [kL, kR] = split(speech); const [fL] = split(ducked);
const run = createDucker(SR, DUCK.threshold, DUCK.ratio, DUCK.attackMs, DUCK.releaseMs, DUCK.knee);
const oL = new Float32Array(n); const oR = new Float32Array(n); const gains = new Float32Array(n);
// In blocks of 128, as the audio thread runs it.
for (let i = 0; i < n; i += 128) { const e = Math.min(n, i + 128); run(mL.subarray(i, e), mR.subarray(i, e), kL.subarray(i, e), kR.subarray(i, e), oL.subarray(i, e), oR.subarray(i, e), e - i, gains.subarray(i, e)); }

const W = SR / 20;
const db = (x, a, b) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return 10 * Math.log10(s / (b - a) + 1e-20); };
let worst = 0; let deepest = 0;
for (let a = 0; a + W <= n; a += W) { worst = Math.max(worst, Math.abs(db(oL, a, a + W) - db(fL, a, a + W))); deepest = Math.min(deepest, db(oL, a, a + W) - db(mL, a, a + W)); }
t('the preview lowers the music as ffmpeg does, in every 50 ms window', worst < 0.2, `worst ${worst.toFixed(3)} dB`);
t('speech lowers the music by a clear amount', deepest < -6, `deepest ${deepest.toFixed(1)} dB`);
const pause = Math.round(1.45 * SR);
t('the music comes back up in a pause (release 600 ms)', gains[pause] > gains[Math.round(0.7 * SR)], `${gains[Math.round(0.7 * SR)].toFixed(3)} -> ${gains[pause].toFixed(3)}`);
let most = 0; for (let i = 0; i < n; i++) most = Math.max(most, gains[i]);
t('it only ever lowers, never raises', most <= 1 + 1e-9, `highest gain ${most.toFixed(6)}`);

// Mono made stereo: ffmpeg puts it in both channels at -3 dB.
const mono = f32(ff(['-f', 'lavfi', '-i', `sine=f=440:d=0.2:sample_rate=${SR}`, '-f', 'f32le', '-ac', '1', '-']));
const viaFf = f32(ff(['-f', 'lavfi', '-i', `sine=f=440:d=0.2:sample_rate=${SR}`, '-af', STEREO, '-f', 'f32le', '-ac', '2', '-']));
const uL = new Float32Array(mono.length); const uR = new Float32Array(mono.length);
upmixLikeFfmpeg([mono], uL, uR);
let diff = 0; for (let i = 0; i < mono.length; i++) diff = Math.max(diff, Math.abs(uL[i] - viaFf[2 * i]), Math.abs(uR[i] - viaFf[2 * i + 1]));
t('mono is made stereo as ffmpeg makes it (-3 dB in both)', diff < 1e-4, `max sample difference ${diff.toExponential(2)}`);
const sL = new Float32Array([0.5, -0.25]); const sR = new Float32Array([0.1, 0.2]); const xL = new Float32Array(2); const xR = new Float32Array(2);
upmixLikeFfmpeg([sL, sR], xL, xR);
t('stereo passes through as it is', xL[0] === 0.5 && xR[1] === Math.fround(0.2));

// The worklet module carries the same code: it must parse and register both processors.
const registered = [];
new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', WORKLET_SOURCE)(class {}, (name) => registered.push(name), SR);
t('the worklet module parses and registers cue-duck and cue-upmix', registered.join(',') === 'cue-duck,cue-upmix');
process.exit(fail ? 1 : 0);
