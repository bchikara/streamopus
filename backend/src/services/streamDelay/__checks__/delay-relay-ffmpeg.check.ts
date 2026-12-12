// The stream delay relay for real (tracker stream-abr-delay-failover): a local MediaMTX on free ports, a test
// source whose brightness is a clock (luma = 4 x seconds), the relay with its real ffmpeg stages pushing to a
// second path of the same server. It measures the delay viewers get (target 10 s, a 2 s segment of slack
// plus reading), checks it holds steady, then stops the source and checks the relay plays out the buffered
// seconds before ending (the end of the show is not cut). Skipped when ffmpeg or mediamtx is not installed.
//
//   run (from backend/):  npx tsx src/services/streamDelay/__checks__/delay-relay-ffmpeg.check.ts

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DelayRelay, type RelaySpec } from '../relay';
import { processDeps } from '../processDeps';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const has = (bin: string): boolean => spawnSync(bin, ['--help'], { stdio: 'ignore' }).error === undefined;

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
  });
}

/** One frame of the stream at `url`: its brightness read as the source's clock (seconds), or null. */
function clockOf(url: string): number | null {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-rw_timeout', '8000000', '-i', url, '-frames:v', '1', '-vf', 'signalstats,metadata=print:key=lavfi.signalstats.YAVG', '-f', 'null', '-'], { encoding: 'utf8', timeout: 15_000 });
  const m = /YAVG=([0-9.]+)/.exec(`${r.stderr}${r.stdout}`);
  return m ? Number(m[1]) / 4 : null;
}

async function main(): Promise<void> {
  if (!has('ffmpeg') || !has('mediamtx')) { process.stdout.write('skip: ffmpeg or mediamtx not installed\n\nALL PASS\n'); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-delay-check-'));
  const rtmp = await freePort();
  fs.writeFileSync(path.join(dir, 'mtx.yml'), [
    'logLevel: error', 'api: no', 'rtsp: no', 'webrtc: no', 'srt: no', 'hls: no', 'metrics: no', 'pprof: no', 'playback: no',
    `rtmpAddress: 127.0.0.1:${rtmp}`, 'pathDefaults:', '  source: publisher', 'paths:', '  all_others:', '',
  ].join('\n'));
  const children: ChildProcess[] = [];
  const run = (bin: string, args: string[]) => { const c = spawn(bin, args, { stdio: 'ignore' }); children.push(c); return c; };
  run('mediamtx', [path.join(dir, 'mtx.yml')]);
  await sleep(1500);
  const base = `rtmp://127.0.0.1:${rtmp}`;
  const startedAt = Date.now();
  const source = run('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', '-re',
    '-f', 'lavfi', '-i', "color=c=black:s=320x240:r=25,geq=lum='mod(T*4\\,256)':cb=128:cr=128", '-f', 'lavfi', '-i', 'sine=f=440:r=48000',
    '-c:v', 'libx264', '-preset', 'veryfast', '-g', '50', '-keyint_min', '50', '-sc_threshold', '0', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-f', 'flv', `${base}/delay/d-check`]);
  const spec: RelaySpec = { id: 'check', pullUrl: `${base}/delay/d-check`, target: `${base}/live/out`, backupUrl: null, backupMode: 'off', delaySec: 10, platform: 'Custom' };
  const relay = new DelayRelay(spec, path.join(dir, 'relay'), processDeps('ffmpeg', async () => null), Date.now());
  const ticker = setInterval(() => void relay.step(Date.now()), 500);
  try {
    await sleep(6000);
    t('nothing reaches the platform before the delay is buffered', relay.status().state !== 'live');
    let waited = 0;
    while (relay.status().state !== 'live' && waited < 30_000) { await sleep(500); waited += 500; }
    t('sending once 10 s are buffered', relay.status().state === 'live', relay.status().state);
    const delays: number[] = [];
    for (let i = 0; i < 6; i++) {
      await sleep(6000);
      const c = clockOf(`${base}/live/out`);
      const now = (Date.now() - startedAt) / 1000;
      if (c !== null) delays.push(Number(((now - c) % 64).toFixed(1)));
    }
    t('viewers get the show about 10 s later (10-16 s: the segment being written and the time this probe takes to read add up to a few seconds)', delays.length === 6 && delays.every((d) => d >= 10 && d <= 16), delays.join(', '));
    // ffmpeg's real-time pace catches up on its start-up reading in the first ~20 s (about 1.5 s), then holds.
    const settled = delays.slice(3);
    t('the delay settles and holds (last 15 s within 0.6 s)', settled.length === 3 && Math.max(...settled) - Math.min(...settled) <= 0.6, delays.join(', '));
    source.kill('SIGKILL');
    const stoppedAt = Date.now();
    await sleep(5000);
    t('the platform still gets the buffered seconds after the source stopped', relay.status().state === 'live' && clockOf(`${base}/live/out`) !== null);
    while (!relay.finished && Date.now() - stoppedAt < 60_000) {
      await sleep(500);
    }
    const playedOut = (Date.now() - stoppedAt) / 1000;
    t('then it ends by itself, having played out the delay', relay.finished && playedOut >= 8, `${playedOut.toFixed(1)} s after the source stopped`);
  } finally {
    clearInterval(ticker);
    relay.abort();
    for (const c of children) c.kill('SIGTERM');
    await sleep(500);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

void main().then(() => {
  process.stdout.write(`\n${failed ? `${failed} FAILED` : 'ALL PASS'}\n`);
  process.exit(failed ? 1 : 0);
});
