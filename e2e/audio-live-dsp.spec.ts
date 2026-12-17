import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { test, expect } from './support/test';
import { E2E, hostEntersStudio, mongo, resetSession, savedTracks } from './support/helpers';
import { openMorePanel } from './support/studioPanels';

/**
 * Live mic processing (tracker audio-live-dsp; frontend lib/audio/liveDsp, components/studio/voice).
 *
 * The host's fake mic plays a file that alternates 1.5 s of a 440 Hz tone at -12 dBFS (the voice) with
 * 1.5 s of white noise at about -50 dBFS (the room between words). With the browser's noise suppression
 * off (Settings > Audio; the gate is refused while it is on, the "no double processing" rule) the host
 * turns on Voice > Process my mic with the gate at -40 dB, sees the meter and the gate move and their
 * own row in Everyone's sound, then records a take. ffmpeg on the stored mic track, in 50 ms windows
 * above 2 kHz (only the noise has sound there): the room is at least 15 dB quieter than in the source,
 * while the tone is still there: the processed track, not the raw mic, is what reached the recording.
 *
 * Needs: the stack's storage (MinIO) with R2_* in this process's env, mongosh, ffmpeg.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-live-dsp-e2e-'));
const MIC = path.join(dir, 'voice-and-room.wav');
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i',
  "aevalsrc='if(lt(mod(t,3),1.5),0.25*sin(2*PI*440*t),0.0055*(2*random(0)-1))':s=48000:d=90", '-ac', '1', '-c:a', 'pcm_s16le', MIC]);

test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${MIC}`, '--autoplay-policy=no-user-gesture-required', '--disable-audio-output'],
  },
});

const s3 = new S3Client({ region: 'auto', endpoint: process.env.R2_ENDPOINT, forcePathStyle: true, credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID ?? '', secretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? '' } });

async function download(key: string, name: string): Promise<string> {
  const r = await s3.send(new GetObjectCommand({ Bucket: process.env.R2_BUCKET_NAME ?? '', Key: key }));
  const file = path.join(dir, name);
  fs.writeFileSync(file, Buffer.from(await r.Body!.transformToByteArray()));
  return file;
}

/** volumedetect's loudest sample after `filter`, dB (-200 for silence). */
function maxDb(file: string, filter: string, from = 1): number {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-ss', String(from), '-i', file, '-vn', '-af', `${filter}volumedetect`, '-f', 'null', '-'], { encoding: 'utf8' });
  const m = /max_volume:\s*(-?[\d.]+|-inf) dB/.exec(r.stderr);
  return !m || m[1] === '-inf' ? -200 : Number(m[1]);
}

/**
 * The level above 2 kHz (only the noise has sound there) in 50 ms windows, as a percentile, dB. Half the
 * windows are tone (nothing up there) and half noise, so the 75th percentile is the room between words
 * whatever the take's timing, and never the clicks where tone and noise meet.
 */
function roomDb(file: string, from: number, p = 0.75): number {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-ss', String(from), '-i', file, '-vn', '-af',
    'aresample=48000,highpass=f=2000,highpass=f=2000,asetnsamples=n=2400:p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-', '-f', 'null', '-'], { encoding: 'utf8' });
  const v = [...r.stdout.matchAll(/RMS_level=(-?[\d.]+|-inf)/g)].map((m) => (m[1] === '-inf' ? -150 : Number(m[1]))).sort((a, b) => a - b);
  return v.length ? v[Math.floor(v.length * p)] : -150;
}

test.beforeEach(() => resetSession());
test.afterAll(() => { resetSession(); fs.rmSync(dir, { recursive: true, force: true }); });

test('the gate quiets the room between words in the stream and in the recording', async ({ page: host }) => {
  test.setTimeout(480_000);
  // Studio sound with noise suppression off (and the rest off, so the fake file reaches the chain as it is).
  await host.addInitScript(() => localStorage.setItem('cue:studio-sound', JSON.stringify({ echoCancellation: false, noiseSuppression: false, autoGainControl: false })));
  await hostEntersStudio(host);
  await openMorePanel(host, 'Voice');
  const panel = host.getByTestId('voice-panel');
  await expect(panel).toBeVisible({ timeout: 30_000 });

  await panel.getByTestId('live-dsp-on').click();
  await expect(panel.getByTestId('live-dsp-on')).toHaveAttribute('aria-checked', 'true');
  await expect(panel.getByTestId('live-dsp-gate')).toHaveAttribute('aria-checked', 'true');
  await panel.getByLabel('Gate threshold').fill('-40');
  await expect(panel.getByText('-40 dB')).toBeVisible();
  await expect(panel.getByTestId('live-note-gate-needs-ns-off')).toHaveCount(0);

  // The meter runs from the worklet's readings; the gate opens on the tone and closes on the noise.
  await expect.poll(() => panel.getByTestId('live-meter-in').getAttribute('data-db').then(Number), { timeout: 30_000 }).toBeGreaterThan(-30);
  await expect(panel.getByTestId('live-gate')).toHaveText('Gate closed', { timeout: 15_000 });
  await expect(panel.getByTestId('live-gate')).toHaveText('Gate open', { timeout: 15_000 });

  // The crew sees each person's processing as their browser reports it (here the host's own).
  const hostId = mongo(`print(String(db.users.findOne({email:"${E2E.email}"})._id))`);
  await expect(panel.getByTestId(`sound-state-${hostId}`)).toHaveText('Gate, light compressor, limiter', { timeout: 15_000 });
  await expect.poll(() => mongo(`print(JSON.stringify((db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).audioReports||{})["${hostId}"]||null))`), { timeout: 15_000 }).toContain('"gate":true');
  await host.screenshot({ path: test.info().outputPath('voice-panel.png') });

  const started = Date.now();
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await host.waitForTimeout(12_000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();
  const { status } = await savedTracks(started, 240_000);
  expect(status).toBe('ready');

  const rows = JSON.parse(mongo(`const r=db.recordings.find({sessionId:ObjectId("${E2E.sessionId}"),createdAt:{$gt:new Date(${started})}}).sort({createdAt:-1}).limit(1).toArray()[0]; print(JSON.stringify(db.tracks.find({recordingId:r._id,status:"ready"}).toArray().map(t=>({type:t.type,source:t.sourceType,key:t.s3Key}))))`)) as Array<{ type: string; source: string; key: string }>;
  const mic = rows.find((t) => t.type === 'audio' && t.source === 'mic' && !t.key.startsWith('pending'));
  expect(mic, JSON.stringify(rows)).toBeTruthy();
  const file = await download(mic!.key, `mic${path.extname(mic!.key) || '.webm'}`);
  const levels = { sourceRoom: roomDb(MIC, 0), recordedRoom: roomDb(file, 1), sourceAll: maxDb(MIC, '', 0), recordedAll: maxDb(file, '') };
  test.info().annotations.push({ type: 'levels', description: JSON.stringify(levels) });
  process.stdout.write(`\n[live-dsp] ${JSON.stringify(levels)}\n`);
  expect(levels.recordedRoom, 'the room between words is gated in the recording').toBeLessThan(levels.sourceRoom - 15);
  expect(levels.recordedAll, 'and the voice is still there').toBeGreaterThan(-20);
});
