// Audio enhance for a take (../plan.ts, ../render.ts): the pure planning and real renders.
//
//   run (from backend/):  npx tsx src/services/audioEnhance/__checks__/enhance-plan.check.ts
//   needs: ffmpeg with arnndn
//
// Two synthetic voices take turns: a loud host and a quiet guest whose mic picks up fan noise, hiss
// and a short room echo, recorded as Opus in WebM like the browser does. Enhanced at both targets,
// the master must land on the target loudness under the true-peak ceiling, keep the take's length,
// bring the two speakers within 1.5 dB of each other, lower the noise between sentences, and leave
// the original files untouched. The "before" preview must sit at the same target (a fair A/B). A
// hosted provider (stood in for here) is fed one mixed file and its answer is corrected to the
// target when it comes back off.

import { execFileSync, spawnSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Enhancer } from '../../aiProviders/types';
import {
  ENHANCE_ENGINE, TARGETS, VOICE_STRENGTH, correction, enhanceKeys, gainToTarget, isTarget, masterGraph, mixGraph, sourceSignature, speakerSpread,
} from '../plan';
import { renderEnhance, type VoiceIn } from '../render';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

// Pure planning.
check(TARGETS.podcast.lufs === -16 && TARGETS.video.lufs === -14, 'targets: podcast -16, video -14 LUFS');
check(isTarget('podcast') && isTarget('video') && !isTarget('-16') && !isTarget(undefined), 'only the two named targets are accepted');
check(VOICE_STRENGTH === 's60', 'voices are cleaned at Studio sound\'s default strength (60)');
const a = { trackId: 'a', s3Key: 'uploads/a.webm' };
const b = { trackId: 'b', s3Key: 'uploads/b.webm' };
check(sourceSignature([a, b], 'local') === sourceSignature([b, a], 'local'), 'the signature does not depend on the order of the voices');
check(sourceSignature([a, b], 'local') !== sourceSignature([a, { ...b, s3Key: 'uploads/b2.webm' }], 'local'), 'a replaced file makes the rendition stale');
check(sourceSignature([a, b], 'local') !== sourceSignature([a, b], 'auphonic'), 'another provider makes the rendition stale');
check(ENHANCE_ENGINE.startsWith('enhance-') && ENHANCE_ENGINE.includes('studio-'), 'the engine names its Studio sound engine too');
const keys = enhanceKeys('r1', 'video', 'abc');
check(keys.master === 'uploads/audio-enhance/r1/video-abc.flac' && keys.after.endsWith('video-abc-after.m4a') && keys.before.endsWith('video-abc-before.m4a'), 'stored under uploads/audio-enhance/<recording>/<target>-<signature>');
check(gainToTarget(-25, -16) === 9 && gainToTarget(-10, -14) === -4 && gainToTarget(-80, -16) === 0, 'gain to the target; silence left alone');
check(correction(-16.3, -16) === 0 && correction(-17, -16) === 1 && correction(-90, -16) === 0, 'a correction only past half a LU, never on silence');
check(speakerSpread([{ trackId: 'a', name: 'A', lufs: -18 }, { trackId: 'b', name: 'B', lufs: -31.25 }]) === 13.3 && speakerSpread([{ trackId: 'a', name: 'A', lufs: -18 }]) === 0
  && speakerSpread([{ trackId: 'a', name: 'A', lufs: -18 }, { trackId: 'b', name: 'B', lufs: -90 }]) === 0, 'speaker spread: loudest minus quietest, silence and a lone voice give 0');
check(mixGraph([0]).endsWith('[v0]anull[mix]') && mixGraph([0, 0.4]).includes('amix=inputs=2:normalize=0') && mixGraph([0, 0.4]).includes('adelay=19200S'), 'mix: one voice passes, two are summed at their own level, a late file is delayed');
check(masterGraph([0, 0], 3, 480000).includes('volume=3.00dB') && masterGraph([0, 0], 3, 480000).includes('alimiter=limit=0.8913'), 'master: one gain, then the true-peak limiter at -1 dBTP');

// Real renders.
const RATE = 48000;
const DUR = 15;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enhance-check-'));
const VOICE = (f: number, amp: number, on: string) => `(sin(2*PI*${f}*t+3*sin(2*PI*5*t))+0.6*sin(2*PI*${f * 2}*t)+0.4*sin(2*PI*${f * 3}*t)+0.3*sin(2*PI*${f * 4}*t)+0.1*sin(2*PI*3100*t))*${amp}*(0.55+0.45*sin(2*PI*4*t))*${on}`;
// Host speaks 0-1.5 s of every 5 s, the guest 2.5-4 s; 4.2-4.9 s nobody does (the gaps measured below).
const HOST_ON = 'lt(mod(t,5),1.5)';
const GUEST_ON = 'gte(mod(t,5),2.5)*lt(mod(t,5),4)';

function makeVoices(): { host: string; guest: string } {
  const host = path.join(dir, 'host.wav');
  const guest = path.join(dir, 'guest.webm');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='${VOICE(120, 0.12, HOST_ON)}':s=${RATE}:d=${DUR}`,
    '-f', 'lavfi', '-i', `anoisesrc=color=white:amplitude=0.0006:seed=1:r=${RATE}:d=${DUR}`, '-filter_complex', '[0][1]amix=inputs=2:normalize=0', '-ac', '1', '-c:a', 'pcm_s16le', host]);
  // The guest's file is Opus in WebM, as the browser records it.
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='${VOICE(210, 0.025, GUEST_ON)}':s=${RATE}:d=${DUR}`,
    '-f', 'lavfi', '-i', `anoisesrc=color=pink:amplitude=0.006:seed=3:r=${RATE}:d=${DUR}`, '-f', 'lavfi', '-i', `anoisesrc=color=white:amplitude=0.002:seed=9:r=${RATE}:d=${DUR}`,
    '-filter_complex', '[0]aecho=0.8:0.5:60|110:0.3|0.15[v];[v][1][2]amix=inputs=3:normalize=0', '-ac', '1', '-c:a', 'libopus', '-b:a', '96k', guest]);
  return { host, guest };
}

function samples(file: string): Float32Array {
  const raw = execFileSync('ffmpeg', ['-v', 'fatal', '-i', file, '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-'], { maxBuffer: 64 * 1024 * 1024 });
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
}
const db = (x: Float32Array, from: number, to: number): number => {
  let s = 0; const i0 = Math.round(from * RATE); const i1 = Math.min(x.length, Math.round(to * RATE));
  for (let i = i0; i < i1; i++) s += x[i] * x[i];
  return 10 * Math.log10(s / Math.max(1, i1 - i0) + 1e-20);
};
const avg = (v: number[]): number => v.reduce((s, x) => s + x, 0) / v.length;
const cycles = [0, 1, 2];
const gapDb = (x: Float32Array): number => avg(cycles.map((k) => db(x, k * 5 + 4.2, k * 5 + 4.9)));
const speechDb = (x: Float32Array): number => avg(cycles.flatMap((k) => [db(x, k * 5 + 0.2, k * 5 + 1.3), db(x, k * 5 + 2.7, k * 5 + 3.8)]));
function loud(file: string): { lufs: number; peak: number } {
  const err = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  const sum = err.slice(err.lastIndexOf('Summary:'));
  return { lufs: Number(/I:\s+(-?[\d.]+) LUFS/.exec(sum)?.[1]), peak: Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(sum)?.[1]) };
}
const hash = (file: string): string => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const local: Enhancer = { id: 'local', label: 'local', hosted: false };

function voicesOf(host: string, guest: string): VoiceIn[] {
  return [
    { trackId: 'h', name: 'Host', input: host, leadSec: 0, durationSec: DUR },
    { trackId: 'g', name: 'Guest', input: guest, leadSec: 0, durationSec: DUR },
  ];
}

async function localTarget(host: string, guest: string, target: 'podcast' | 'video'): Promise<void> {
  const out = path.join(dir, target);
  fs.mkdirSync(out);
  const seen: number[] = [];
  const r = await renderEnhance({ voices: voicesOf(host, guest), durationSec: DUR, target, outDir: out, enhancer: local, signal: new AbortController().signal, onProgress: (f) => seen.push(f) });
  const want = TARGETS[target].lufs;
  const m = loud(r.master);
  check(Math.abs(m.lufs - want) <= 0.5, `${target}: master at ${want} LUFS`, m);
  check(m.peak <= -0.7, `${target}: master under the -1 dBTP ceiling`, m);
  check(Math.abs(r.measured.after.lufs - m.lufs) <= 0.2, `${target}: the stored measurement matches the file`, { stored: r.measured.after.lufs, file: m.lufs });
  const y = samples(r.master);
  check(Math.abs(y.length - DUR * RATE) <= 1, `${target}: exactly the take's length`, y.length);
  const spreadBefore = speakerSpread(r.measured.before.speakers);
  const spreadAfter = speakerSpread(r.measured.after.speakers);
  check(spreadBefore >= 10 && spreadAfter <= 1.5, `${target}: speakers levelled (${spreadBefore} dB apart before, ${spreadAfter} after)`, { spreadBefore, spreadAfter });
  const bef = samples(r.before);
  const sepBefore = speechDb(bef) - gapDb(bef);
  const sepAfter = speechDb(y) - gapDb(y);
  // The quiet guest is raised about 23 dB to match the host, so their noise rises with them; the mix still must not get noisier.
  check(sepAfter >= sepBefore, `${target}: the mix is no noisier against speech after levelling`, { sepBefore, sepAfter });
  const g0 = samples(guest);
  const g1 = samples(path.join(out, 'voice-1', `clean-${VOICE_STRENGTH}.flac`));
  const guestBefore = avg(cycles.map((k) => db(g0, k * 5 + 2.7, k * 5 + 3.8))) - gapDb(g0);
  const guestAfter = avg(cycles.map((k) => db(g1, k * 5 + 2.7, k * 5 + 3.8))) - gapDb(g1);
  check(guestAfter - guestBefore >= 10, `${target}: the noisy guest's speech over their own noise at least 10 dB better`, { guestBefore, guestAfter });
  const b = loud(r.before);
  check(Math.abs(b.lufs - want) <= 1, `${target}: the before preview is at the same target (fair A/B)`, b);
  check(Math.abs(loud(r.after).lufs - want) <= 0.7, `${target}: the after preview plays at the target`, loud(r.after));
  check(seen.length > 5 && seen.every((f, i) => i === 0 || f >= seen[i - 1] - 1e-9) && seen[seen.length - 1] === 1, `${target}: progress only moves forward and ends at 1`);
  process.stdout.write(`  ${target}: master ${m.lufs} LUFS / ${m.peak} dBTP; speakers ${spreadBefore} -> ${spreadAfter} dB apart; mix speech over the gaps ${sepBefore.toFixed(1)} -> ${sepAfter.toFixed(1)} dB; guest speech over their noise ${guestBefore.toFixed(1)} -> ${guestAfter.toFixed(1)} dB\n`);
}

async function hosted(host: string, guest: string): Promise<void> {
  const out = path.join(dir, 'hosted');
  fs.mkdirSync(out);
  let sent = '';
  // Stands in for a hosted service that hands back its file 3 dB under the target: the server corrects it once.
  const fake: Enhancer = {
    id: 'auphonic', label: 'fake', hosted: true,
    async enhanceFile(req) {
      sent = req.file;
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', req.file, '-af', 'loudnorm=I=-19:TP=-2:LRA=11', '-ar', '48000', '-c:a', 'flac', req.outPath]);
    },
  };
  const r = await renderEnhance({ voices: voicesOf(host, guest), durationSec: DUR, target: 'podcast', outDir: out, enhancer: fake, signal: new AbortController().signal });
  check(path.basename(sent) === 'original-mix.flac' && Math.abs(samples(sent).length - DUR * RATE) <= 1, 'hosted: given one mixed file of the take');
  const m = loud(r.master);
  check(Math.abs(m.lufs + 16) <= 0.5 && path.basename(r.master) === 'master-fixed.flac', 'hosted: an answer off target is brought to it', m);
  check(r.measured.after.speakers.length === 0 && r.measured.before.speakers.length === 2, 'hosted: no per-speaker numbers after (one mixed file)');
}

async function run(): Promise<void> {
  const { host, guest } = makeVoices();
  const sums = [hash(host), hash(guest)];
  await localTarget(host, guest, 'podcast');
  await localTarget(host, guest, 'video');
  await hosted(host, guest);
  check(hash(host) === sums[0] && hash(guest) === sums[1], 'the original files are untouched');
}

run()
  .catch((e: unknown) => { fail++; process.stdout.write(`  FAIL threw: ${(e as Error).message}\n`); })
  .finally(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    process.stdout.write(`${pass} passed, ${fail} failed\n`);
    process.exit(fail ? 1 : 0);
  });
