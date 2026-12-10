// A show's intro and outro on an export or episode (utils/bookendRules.ts, services/export/bookends.ts).
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-bookends.check.ts
//   needs: ffmpeg
//
// Pure rules first (placement with and without overlap, limits, choices, chapters, which bookends a
// video takes), then real sound through bookendAudio: an episode of tone bursts with a music intro and
// outro comes out exactly intro + episode + outro - 2 crossfades long, at -16 LUFS within 1 LU and under
// -1 dBTP; the intro's tail is ducked while the episode talks; a video export with video bookends gets
// the right frame count and length.

import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileProblem, forKind, planBookends, readChoice, readTiming, shiftChapters, soundOnlyNote, withEnds, DEFAULT_SETTINGS, type ResolvedBookends } from '../../../utils/bookendRules';
import { shiftCaptionText } from '../../podcast/episodeBookends';
import { bookendAudio, bookendGraph, bookendVideo, type BookendInputs } from '../bookends';
import { measureLoudness } from '../renderAudio';
import { encoderFor } from '../codecs';
import { probeMedia } from '../ffmpegRun';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`ok   ${name}\n`); } else { fail++; process.stdout.write(`FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 26 });

function rules(): void {
  const a = planBookends(8, 60, 10, 2, true);
  check(a.mainAt === 6 && a.outroAt === 64 && a.totalSec === 74, 'audio: joins overlap by the crossfade', a);
  const v = planBookends(8, 60, 10, 2, false);
  check(v.mainAt === 8 && v.outroAt === 68 && v.totalSec === 78 && v.introFade === 2, 'video: end to end, fades inside the bookends', v);
  const short = planBookends(2, 4, 0, 5, true);
  check(short.introOverlap === 1 && short.outroAt === null && short.totalSec === 5, 'overlap never over half the intro or a quarter of the episode', short);
  check(planBookends(0, 30, 0, 2, true).totalSec === 30, 'no bookends: the episode as it is');
  const modeOf = (v: unknown) => { const r = readChoice(v); return typeof r === 'string' ? r : r.mode; };
  check(modeOf(undefined) === 'show' && modeOf('none') === 'none', 'choice: show by default, none');
  const c = readChoice({ mode: 'custom', intro: '0123456789abcdef01234567', outro: null });
  check(typeof c === 'object' && c.mode === 'custom' && c.intro === '0123456789abcdef01234567' && c.outro === null, 'choice: custom ids', c);
  check(typeof readChoice({ mode: 'custom', intro: '../x' }) === 'string', 'choice: a non-id is refused');
  check(typeof readTiming({ crossfadeSec: 9 }, DEFAULT_SETTINGS) === 'string' && typeof readTiming({ duckDb: 40 }, DEFAULT_SETTINGS) === 'string', 'timing limits');
  check(fileProblem('intro', { durationSec: 200, audio: true, video: false }, 1000) !== null, 'an intro over 90 s is refused');
  check(fileProblem('outro', { durationSec: 30, audio: false, video: true }, 1000) !== null, 'a silent video is refused');
  check(fileProblem('intro', { durationSec: 10, audio: true, video: true }, 1000) === null, 'a 10 s video with sound is fine');
  const ch = shiftChapters([{ start: 0, title: 'Hello' }, { start: 30, title: 'Two' }], a);
  check(ch.length === 3 && ch[0].title === 'Intro' && ch[1].start === 6 && ch[2].start === 36, 'chapters move after the intro', ch);
  check(shiftCaptionText('00:00:01,500 --> 00:00:02,000', 6.25) === '00:00:07,750 --> 00:00:08,250', 'captions move after the intro');
  check(withEnds([{ start: 0, title: 'A' }, { start: 5, title: 'B' }], 9)[1].end === 9, 'the last chapter ends with the file');
  const mixed: ResolvedBookends = { intro: { assetId: 'a', src: 's', name: 'Intro', kind: 'sound', durationSec: 5 }, outro: { assetId: 'b', src: 't', name: 'Outro', kind: 'video', durationSec: 5 }, crossfadeSec: 2, duckDb: 12 };
  const onVideo = forKind(mixed, true);
  check(!onVideo?.intro && Boolean(onVideo?.outro) && Boolean(soundOnlyNote(mixed)), 'a video keeps only video bookends and says so', onVideo);
  check(Boolean(forKind(mixed, false)?.intro), 'audio takes both');
  const g = bookendGraph(a, { intro: true, outro: true }, 8, 12, 74 * 48000);
  check(g.includes('sidechaincompress') && g.includes('adelay=288000S') && g.endsWith('[mix]'), 'graph ducks both and places the episode', g.slice(0, 200));
}

/** Mean level (dB) of a stretch of a file. */
function rmsOf(file: string, from: number, to: number): number {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-ss', String(from), '-t', String(to - from), '-i', file, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  return Number(/mean_volume: (-?[\d.]+) dB/.exec(r.stderr)?.[1] ?? 'NaN');
}

async function sound(dir: string): Promise<void> {
  const ctx = { signal: new AbortController().signal, workDir: dir };
  const main = path.join(dir, 'main.wav');
  const intro = path.join(dir, 'intro.wav');
  const outro = path.join(dir, 'outro.wav');
  // The episode: speech-like bursts (0.4 s tone, 0.2 s gap) for 30 s. Music: steady chords.
  ff(['-f', 'lavfi', '-i', "aevalsrc='0.3*sin(2*PI*220*t)*lt(mod(t,0.6),0.4)':s=48000:d=30", '-ac', '2', main]);
  ff(['-f', 'lavfi', '-i', "aevalsrc='0.2*sin(2*PI*330*t)+0.2*sin(2*PI*495*t)':s=48000:d=8", '-ac', '2', intro]);
  ff(['-f', 'lavfi', '-i', "aevalsrc='0.2*sin(2*PI*262*t)+0.2*sin(2*PI*392*t)':s=48000:d=6", '-ac', '2', outro]);
  const b: ResolvedBookends = { intro: { assetId: 'a', src: 'x', name: 'Intro', kind: 'sound', durationSec: 8 }, outro: { assetId: 'b', src: 'y', name: 'Outro', kind: 'sound', durationSec: 6 }, crossfadeSec: 2, duckDb: 12 };
  const inputs: BookendInputs = { intro: { path: intro, sec: 8, file: b.intro! }, outro: { path: outro, sec: 6, file: b.outro! } };
  const out = path.join(dir, 'episode.mp3');
  const r = await bookendAudio({ mainPath: main, mainSec: 30, inputs, b, overlap: true, loudness: '-16', format: 'mp3', outPath: out }, ctx);
  const probe = await probeMedia(out);
  check(near(r.plan.totalSec, 40, 0.001), 'planned 8 + 30 + 6 - 2 - 2 = 40 s', r.plan);
  check(near(probe.durationSec, 40, 0.06), 'the MP3 is 40 s long', probe.durationSec);
  const lu = await measureLoudness(out, ctx);
  check(Boolean(lu) && near(lu!.integrated, -16, 1), 'the whole episode is -16 LUFS within 1 LU', lu);
  check(Boolean(lu) && lu!.truePeak <= -0.9, 'true peak at or under -1 dBTP', lu);
  // The same intro with no episode talking under it (silence) is louder than when ducked.
  const quiet = path.join(dir, 'quiet.wav');
  ff(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '30', quiet]);
  const outQ = path.join(dir, 'quiet.wav.out.wav');
  await bookendAudio({ mainPath: quiet, mainSec: 30, inputs: { intro: inputs.intro }, b, overlap: true, loudness: 'off', format: 'wav', outPath: outQ }, ctx);
  const outD = path.join(dir, 'talk.wav.out.wav');
  await bookendAudio({ mainPath: main, mainSec: 30, inputs: { intro: inputs.intro }, b, overlap: true, loudness: 'off', format: 'wav', outPath: outD }, ctx);
  // The episode starts at 6 s; 6.45-6.55 s is a gap between its first bursts, so only the intro's tail is heard there.
  const tailQuiet = rmsOf(outQ, 6.45, 6.55);
  const tailTalk = rmsOf(outD, 6.45, 6.55);
  check(tailTalk < tailQuiet - 3, 'the intro\'s tail goes down while the episode talks', { tailQuiet, tailTalk });

  // A video with video bookends: frames add up, sound as long as the picture.
  const mainV = path.join(dir, 'main.mp4');
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=6', '-f', 'lavfi', '-i', "aevalsrc='0.3*sin(2*PI*220*t)':s=48000:d=6", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', mainV]);
  const introV = path.join(dir, 'introV.mp4');
  ff(['-f', 'lavfi', '-i', 'color=c=red:s=320x320:r=25:d=3', '-f', 'lavfi', '-i', "aevalsrc='0.2*sin(2*PI*330*t)':s=48000:d=3", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', introV]);
  const vb: ResolvedBookends = { intro: { assetId: 'c', src: 'z', name: 'Intro video', kind: 'video', durationSec: 3 }, crossfadeSec: 1, duckDb: 12 };
  const outV = path.join(dir, 'final.mp4');
  const pv = await probeMedia(introV);
  const res = await bookendVideo({ mainPath: mainV, mainFrames: 180, fps: 30, canvas: { w: 640, h: 360 }, inputs: { intro: { path: introV, sec: pv.audio?.durationSec ?? 3, file: vb.intro! } }, b: vb, codec: 'h264', encoder: encoderFor('h264'), loudness: '-16', workDir: dir, outPath: outV }, ctx);
  const fv = await probeMedia(outV, true);
  check(res.frames === 180 + Math.round((pv.audio?.durationSec ?? 3) * 30) && fv.video?.width === 640, 'video: intro frames + episode frames at the export size', { frames: res.frames, w: fv.video?.width });
  check(near(fv.audio?.durationSec ?? 0, res.frames / 30, 0.05), 'video: sound as long as the picture', { audio: fv.audio?.durationSec, picture: res.frames / 30 });
}

async function main(): Promise<void> {
  rules();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-bookends-'));
  try { await sound(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}
void main();
