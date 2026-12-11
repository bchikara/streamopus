import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { test, expect, type Page } from './support/test';
import { API_URL as API, E2E, LIVEKIT_WS, hostEntersStudio, mongo, resetSession, savedTracks, signIn } from './support/helpers';
import { rendererToken } from './support/scenes';
import { openMorePanel } from './support/studioPanels';

/**
 * Keep music out of recordings and clips (tracker rec-music-filter, backend utils/musicFilter.ts).
 *
 * 1. With the setup's switch on, the host plays the soundboard to everyone during a take. Checked with
 *    real ffmpeg on the stored tracks: the music is its own 'music' track; the saved recording's mix
 *    (every voice track) has none of it; the program (what aired: voices plus music) has it. The voice
 *    is a fake mic playing a 440 Hz tone (--use-file-for-fake-audio-capture), the music is the board's
 *    Background Beat, measured above 2 kHz where only the music has sound. The stream renderer, opened
 *    as the live stream and as the saved finished show ('stage-nomusic', what the program recording
 *    egress uses), plays the board only for the live stream.
 * 2. A clip of a take with computer sound: the composer shows the copyright reminder, clip review warns
 *    that music may be included and mutes the take's computer sound for the clip's stretch (ffmpeg checks
 *    the stored file).
 *
 * Needs: the stack's storage (MinIO) with R2_* in this process's env, mongosh, ffmpeg.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-music-e2e-'));
const VOICE = path.join(dir, 'voice-440.wav');
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=60:sample_rate=48000', '-ac', '1', '-c:a', 'pcm_s16le', VOICE]);

test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${VOICE}`, '--autoplay-policy=no-user-gesture-required', '--disable-audio-output'],
  },
});

const s3 = new S3Client({ region: 'auto', endpoint: process.env.R2_ENDPOINT, forcePathStyle: true, credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID ?? '', secretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? '' } });
const BUCKET = process.env.R2_BUCKET_NAME ?? '';

async function download(key: string, name: string): Promise<string> {
  const r = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
  const file = path.join(dir, name);
  fs.writeFileSync(file, Buffer.from(await r.Body!.transformToByteArray()));
  return file;
}

const parseDb = (text: string): number => { const m = /max_volume:\s*(-?[\d.]+|-inf) dB/.exec(text); return !m || m[1] === '-inf' ? -200 : Number(m[1]); };

/** volumedetect's loudest sample (it prints on stderr), dB; -200 for silence or no sound. */
function volumedetect(args: string[], filter = 'volumedetect'): number {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', ...args, ...(args.includes('-filter_complex') ? [] : ['-vn', '-af', filter]), '-f', 'null', '-'], { encoding: 'utf8' });
  return parseDb(r.stderr);
}

/** The loudest sample above 2 kHz of the inputs mixed (the music's hats and snare; the 440 Hz voice has nothing there), dB. */
function measure(inputs: string[], from: number, to: number): number {
  const band = 'highpass=f=2000,highpass=f=2000,volumedetect';
  const cut = (f: string) => ['-ss', from.toFixed(2), '-to', to.toFixed(2), '-i', f];
  if (inputs.length === 1) return volumedetect(cut(inputs[0]), band);
  const graph = `${inputs.map((_, i) => `[${i}:a:0]`).join('')}amix=inputs=${inputs.length}:normalize=0,${band}`;
  return volumedetect([...inputs.flatMap(cut), '-filter_complex', graph]);
}

/** A file's length in seconds (ffprobe). */
const lengthOf = (file: string): number => Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }).stdout.trim());

/** Audio elements on the stream page fed by a live room track. */
const egressStreams = (page: Page) => page.evaluate(() => Array.from(document.querySelectorAll('audio')).filter((a) => a.srcObject instanceof MediaStream && (a.srcObject as MediaStream).getAudioTracks().length > 0).length);

async function call(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> };
  }, { api: API, method, url, body });
}

test.beforeEach(() => resetSession());
test.afterAll(() => { resetSession(); fs.rmSync(dir, { recursive: true, force: true }); });

test('soundboard music is its own track: the saved mix has none, the program has it', async ({ page: host, browser }) => {
  test.setTimeout(480_000);
  // The switch on for the host's setup, and that setup chosen for the session (the take reads it when it starts).
  mongo(`const u=db.users.findOne({email:"${E2E.email}"}); db.setups.updateMany({userId:u._id},{$set:{musicOut:true}}); const st=db.setups.findOne({userId:u._id}); db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$set:{"live.setupId":st._id}})`);
  await hostEntersStudio(host);
  await openMorePanel(host, 'Sounds');
  await expect(host.getByRole('button', { name: /Background Beat/ })).toBeVisible({ timeout: 30_000 });

  const started = Date.now();
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await host.waitForTimeout(2000);
  await host.getByRole('button', { name: /Background Beat/ }).click();
  await host.getByRole('button', { name: 'Play', exact: true }).click();
  await host.getByRole('radio', { name: 'Play to everyone' }).click();

  // The stream renderer as the live stream (music) and as the saved finished show (no music).
  const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } });
  const live = await rctx.newPage();
  await live.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);
  const saved = await rctx.newPage();
  await saved.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}&layout=stage-nomusic`);
  await expect(live.locator('main[data-music="on"]')).toBeVisible({ timeout: 60_000 });
  await expect(saved.locator('main[data-music="off"]')).toBeVisible({ timeout: 60_000 });
  // Both hear the host's mic; only the live stream also takes the board's track.
  await expect.poll(() => egressStreams(live), { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
  await expect.poll(() => egressStreams(saved), { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
  expect(await egressStreams(saved), 'the saved show plays no soundboard track').toBe((await egressStreams(live)) - 1);
  await rctx.close();

  await host.waitForTimeout(6000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();
  const { status } = await savedTracks(started, 240_000);
  expect(status).toBe('ready');

  const rows = JSON.parse(mongo(`const r=db.recordings.find({sessionId:ObjectId("${E2E.sessionId}"),createdAt:{$gt:new Date(${started})}}).sort({createdAt:-1}).limit(1).toArray()[0]; print(JSON.stringify({music:r.music||null,tracks:db.tracks.find({recordingId:r._id,status:"ready"}).toArray().map(t=>({type:t.type,source:t.sourceType,key:t.s3Key}))}))`)) as { music: { out?: boolean } | null; tracks: Array<{ type: string; source: string; key: string }> };
  expect(rows.music?.out, JSON.stringify(rows)).toBe(true);
  const musicRows = rows.tracks.filter((t) => t.source === 'music');
  expect(musicRows.length, JSON.stringify(rows.tracks)).toBe(1);
  // The saved mix: each person's voice track (what the editor and audiograms mix; the camera file carries the same voice).
  const voices = rows.tracks.filter((t) => t.type === 'audio' && t.source === 'mic' && !t.key.startsWith('pending'));
  expect(voices.length, JSON.stringify(rows.tracks)).toBeGreaterThan(0);

  const musicFile = await download(musicRows[0].key, 'music.webm');
  const voiceFiles = await Promise.all(voices.map((v, i) => download(v.key, `voice-${i}${path.extname(v.key) || '.webm'}`)));
  // Before the board started (the first 2 s of the take) and the last seconds, while it played.
  const end = Math.min(lengthOf(musicFile), ...voiceFiles.map(lengthOf));
  const [b0, b1, d0, d1] = [0.3, 1.5, end - 5, end - 1];
  const music = { before: measure([musicFile], b0, b1), during: measure([musicFile], d0, d1) };
  const mix = { before: measure(voiceFiles, b0, b1), during: measure(voiceFiles, d0, d1) };
  const program = measure([...voiceFiles, musicFile], d0, d1);
  test.info().annotations.push({ type: 'levels above 2 kHz', description: JSON.stringify({ music, mix, program }) });
  expect(music.during, 'the music track holds the soundboard').toBeGreaterThan(-35);
  expect(music.before, 'and nothing before it played').toBeLessThan(-60);
  // The 440 Hz voice leaves a steady floor above 2 kHz; the music would lift it.
  expect(mix.during, `the saved mix has no music in it ${JSON.stringify(mix)}`).toBeLessThan(mix.before + 3);
  expect(mix.during, 'far under the music').toBeLessThan(music.during - 15);
  expect(program, 'the program (voices plus music) has it').toBeGreaterThan(mix.during + 10);
  // The voice itself is there (the 440 Hz tone), so the mix is not just empty.
  expect(volumedetect(['-i', voiceFiles[0]]), 'the voice track has the voice').toBeGreaterThan(-60);
});

const RECORDING = '6af40471c845a38a4dc6ee31';
const CLIP = '6af40471c845a38a4dc6ee41';
const SCREEN_KEY = 'uploads/e2e-music/screen-sound.mp3';

test('a clip of a take with computer sound: copyright reminder, music warning, mute a stretch', async ({ page }) => {
  test.setTimeout(240_000);
  const seeded = execFileSync('node', [path.join(__dirname, 'support/seed-content-engine.cjs')], { encoding: 'utf8', env: { ...process.env, MONGODB_URI: process.env.E2E_MONGO_URI ?? '' } });
  expect(seeded).toContain(RECORDING);
  // The take's computer sound: 20 s of a tone, stored like an extracted system-audio track.
  const screen = path.join(dir, 'screen.mp3');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=20', '-c:a', 'libmp3lame', '-b:a', '128k', screen]);
  await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: SCREEN_KEY, Body: fs.readFileSync(screen), ContentType: 'audio/mpeg' }));
  mongo(`const u=db.users.findOne({email:"${E2E.email}"}); const r=ObjectId("${RECORDING}");
    db.tracks.deleteMany({recordingId:r,sourceId:"e2e-screen-audio"});
    db.tracks.insertOne({recordingId:r,participantId:u._id,sourceId:"e2e-screen-audio",sourceType:"system-audio",sourceName:"Screen sound",type:"audio",s3Bucket:"x",s3Key:"${SCREEN_KEY}",url:"${SCREEN_KEY}",size:1,codec:"mp3",bitrate:128000,duration:20,format:"audio/mpeg",status:"ready",chunkIds:[],chunkCount:0,qualityProfile:"source",isOriginalQuality:true,hidden:false,createdAt:new Date(),updatedAt:new Date()});
    db.clips.deleteMany({_id:ObjectId("${CLIP}")});
    db.clips.insertOne({_id:ObjectId("${CLIP}"),recordingId:r,projectId:ObjectId("6af40471c845a38a4dc6ee18"),userId:u._id,startSec:4,endSec:9,transcript:"the price is the hardest part",title:"E2E music clip",score:70,signals:{paceRatio:1,hookCount:0,questionCount:0,meanConfidence:0.9,durationSec:5},status:"ready",s3Key:"exports/e2e-content/cut.mp4",size:1000,aspectRatio:"9:16",createdAt:new Date(),updatedAt:new Date()})`);

  await signIn(page);
  await page.goto('/dashboard');
  const m = await call(page, 'GET', `/api/recordings/${RECORDING}/music`);
  expect(m.status).toBe(200);
  const music = m.body.music as { mixed: boolean; remind: boolean; canMute: boolean; warning: string };
  expect(music.mixed && music.remind && music.canMute, JSON.stringify(music)).toBe(true);

  await page.goto(`/dashboard/library/rec-${RECORDING}?tab=moments`);
  const card = page.locator(`[data-clip-id="${CLIP}"]`);
  await expect(card).toBeVisible({ timeout: 60_000 });

  // Publish: the reminder sits beside the video, and it says it is not a check.
  await card.getByTestId('publish-open').click();
  const reminder = page.getByTestId('copyright-reminder');
  await expect(reminder).toBeVisible({ timeout: 30_000 });
  await expect(reminder).toContainText(/does not check for copyrighted music/);
  await page.getByRole('button', { name: 'Cancel' }).click();

  // Clip review: the warning and one action for the clip's stretch.
  await card.getByRole('button', { name: 'Preview' }).click();
  const notice = card.getByTestId('music-notice');
  await expect(notice).toBeVisible({ timeout: 30_000 });
  await expect(notice).toContainText(/Music may be included/);
  await notice.getByRole('button', { name: /Mute computer sound 0:04 to 0:09/ }).click();
  await expect(notice.getByRole('status')).toContainText(/Muting 0:04 to 0:09/);

  // The stored computer sound is silent in the stretch and untouched outside it.
  await expect.poll(() => mongo(`print(JSON.stringify(db.tracks.findOne({recordingId:ObjectId("${RECORDING}"),sourceId:"e2e-screen-audio"}).soundMutes||[]))`), { timeout: 120_000 }).toBe('[{"startSec":4,"endSec":9}]');
  const muted = await download(SCREEN_KEY, 'screen-muted.mp3');
  expect(volumedetect(['-ss', '5', '-to', '8', '-i', muted]), 'muted inside the stretch').toBeLessThan(-60);
  expect(volumedetect(['-ss', '11', '-to', '15', '-i', muted]), 'sound after the stretch kept').toBeGreaterThan(-30);
  mongo(`db.clips.deleteMany({_id:ObjectId("${CLIP}")}); db.tracks.deleteMany({recordingId:ObjectId("${RECORDING}"),sourceId:"e2e-screen-audio"})`);
});
