// Stream delay, failover and reconnect through the real stream health monitor (tracker
// stream-abr-delay-failover), with the egress stand-in (services/egressStub.ts: real ffmpeg pushes) and two
// local MediaMTX servers standing in for the platforms. No LiveKit, Mongo or Redis: the studio store and the
// relay leases fall back to this process (Redis is pointed at a closed port).
//
// - Failover: a "YouTube" destination whose main server refuses the connection moves to its backup server
//   by itself and reads Live, "On the backup server".
// - Reconnect: a destination whose server goes away for a few seconds comes back by itself with backoff and
//   reads "Reconnected to Custom after N s".
// - Delay: a destination with a 6 s delay goes out through the relay: connecting "Holding the stream back",
//   then Live with "Delayed by 6 s", and the platform gets the stream.
// - A stream that ends without anyone stopping it reads failed (never silently), one stopped on purpose ended.
// Skipped when ffmpeg or mediamtx is not installed. About 90 s.
//
//   run (from backend/):  npx tsx src/services/streamHealth/__checks__/stream-delivery-live.check.ts

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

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

const children: ChildProcess[] = [];
function mediaServer(dir: string, name: string, port: number): ChildProcess {
  const file = path.join(dir, `${name}.yml`);
  fs.writeFileSync(file, ['logLevel: error', 'api: no', 'rtsp: no', 'webrtc: no', 'srt: no', 'hls: no', 'metrics: no', 'pprof: no', 'playback: no',
    `rtmpAddress: 127.0.0.1:${port}`, 'pathDefaults:', '  source: publisher', 'paths:', '  all_others:', ''].join('\n'));
  const c = spawn('mediamtx', [file], { stdio: 'ignore' });
  children.push(c);
  return c;
}

/** Is something publishing on this path? (a reader gets a frame) */
function receiving(url: string): boolean {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-rw_timeout', '5000000', '-i', url, '-frames:v', '1', '-f', 'null', '-'], { timeout: 10_000 });
  return r.status === 0;
}

async function waitFor(what: () => boolean, ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) { if (what()) return true; await sleep(500); }
  return what();
}

async function main(): Promise<void> {
  if (!has('ffmpeg') || !has('mediamtx')) { process.stdout.write('skip: ffmpeg or mediamtx not installed\n\nALL PASS\n'); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-delivery-check-'));
  const [stable, flaky, closed, redis] = await Promise.all([freePort(), freePort(), freePort(), freePort()]);
  Object.assign(process.env, {
    NODE_ENV: 'development', MONGODB_URI: 'mongodb://127.0.0.1:1/none', JWT_SECRET: 'check-only', JWT_REFRESH_SECRET: 'check-only-2',
    REDIS_HOST: '127.0.0.1', REDIS_PORT: String(redis), EGRESS_STUB: '1',
    STREAM_DELAY_INGEST_URL: `rtmp://127.0.0.1:${stable}/delay`, STREAM_DELAY_DIR: dir, MEDIA_PUBLISH_PASS: '',
  });
  const { fakeEgress } = await import('../../egressStub');
  const { healthSnapshot, watchStream } = await import('../monitor');
  const { planDelivery } = await import('../../streamDelivery');
  const { noteStoppedOnPurpose } = await import('../persist');
  const { releaseRelays } = await import('../../streamDelay');

  mediaServer(dir, 'stable', stable);
  let flakyServer = mediaServer(dir, 'flaky', flaky);
  await sleep(1500);
  const room = 'check-room';
  const main = `rtmp://127.0.0.1:${closed}/live2/KEY`;
  const backup = `rtmp://127.0.0.1:${stable}/live2-backup/KEY`;
  const plan = await planDelivery(room, [
    { url: main, backupUrl: backup, backupMode: 'failover' },
    { url: `rtmp://127.0.0.1:${flaky}/live/flaky` },
    { url: `rtmp://127.0.0.1:${stable}/live/delayed`, delaySec: 6 },
  ]);
  if (typeof plan === 'string') { t('planned', false, plan); return; }
  t('the delayed destination goes to the relay, not the platform', plan.urls[2].startsWith(`rtmp://127.0.0.1:${stable}/delay/d-`) && plan.metas[2].delaySec === 6);
  const started = await fakeEgress().startRoomCompositeEgress(room, { urls: plan.urls }, { layout: 'stage' });
  watchStream(room, started.egressId, 'landscape', plan.urls, undefined, plan.metas.map((m, i) => (i === 0 ? { ...m, platform: 'YouTube' } : m)));
  const row = (i: number) => healthSnapshot(room).destinations.find((d) => d.id === `${started.egressId}:${i}`);

  try {
    await sleep(4000);
    t('delayed: holding the stream back first', row(2)?.state === 'connecting' && /Holding the stream back/.test(row(2)?.text ?? ''), JSON.stringify(row(2)));
    t('delayed: the row says "Delayed by 6 s"', row(2)?.delayText === 'Delayed by 6 s');
    t('failover: moved to the backup server and live', await waitFor(() => row(0)?.state === 'live' && row(0)?.onBackup === true, 30_000), JSON.stringify(row(0)));
    t('failover: says it is on the backup server', /backup server/.test(row(0)?.text ?? ''));
    t('failover: the backup server gets the stream', receiving(backup));
    t('delayed: live once the delay is buffered', await waitFor(() => row(2)?.state === 'live', 30_000), JSON.stringify(row(2)));
    t('delayed: the platform gets it', receiving(`rtmp://127.0.0.1:${stable}/live/delayed`));
    t('reconnect: live before the drop', row(1)?.state === 'live');
    flakyServer.kill('SIGKILL');
    t('reconnect: the drop shows as reconnecting (not silently)', await waitFor(() => row(1)?.state === 'reconnecting' || row(1)?.state === 'failed', 15_000), JSON.stringify(row(1)));
    await sleep(3000);
    flakyServer = mediaServer(dir, 'flaky', flaky);
    t('reconnect: back by itself, "Reconnected to Custom after N s"', await waitFor(() => row(1)?.state === 'live' && /^Reconnected to Custom after \d+ s\.$/.test(row(1)?.text ?? ''), 45_000), JSON.stringify(row(1)));
    t('reconnect: counted', (row(1)?.reconnects ?? 0) >= 1);

    // A second egress that ends without anyone stopping it, and a third stopped on purpose.
    const lost = await fakeEgress().startRoomCompositeEgress(room, { urls: [`rtmp://127.0.0.1:${stable}/live/lost`] }, { layout: 'stage' });
    watchStream(room, lost.egressId, 'landscape', [`rtmp://127.0.0.1:${stable}/live/lost`]);
    const kept = await fakeEgress().startRoomCompositeEgress(room, { urls: [`rtmp://127.0.0.1:${stable}/live/kept`] }, { layout: 'stage' });
    watchStream(room, kept.egressId, 'landscape', [`rtmp://127.0.0.1:${stable}/live/kept`]);
    const one = (id: string) => healthSnapshot(room).destinations.find((d) => d.id === `${id}:0`);
    await waitFor(() => one(lost.egressId)?.state === 'live' && one(kept.egressId)?.state === 'live', 15_000);
    await fakeEgress().stopEgress(lost.egressId);
    await noteStoppedOnPurpose(kept.egressId);
    await fakeEgress().stopEgress(kept.egressId);
    t('an egress that ended by itself reads failed, with Retry', await waitFor(() => one(lost.egressId)?.state === 'failed' && one(lost.egressId)?.canRetry === true, 12_000), JSON.stringify(one(lost.egressId)));
    t('one stopped on purpose reads ended', one(kept.egressId)?.state === 'ended', JSON.stringify(one(kept.egressId)));
  } finally {
    await fakeEgress().stopEgress(started.egressId).catch(() => undefined);
    await releaseRelays();
    for (const c of children) c.kill('SIGKILL');
    await sleep(500);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

void main().then(() => {
  process.stdout.write(`\n${failed ? `${failed} FAILED` : 'ALL PASS'}\n`);
  process.exit(failed ? 1 : 0);
}, (error: Error) => { process.stdout.write(`FAIL crashed: ${error.message}\n`); process.exit(1); });
