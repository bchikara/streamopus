import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { test, expect, type Page } from './support/test';
import { API_URL, E2E, LIVEKIT_WS, bringOn, guestJoins, hostEntersStudio, mongo, newPerson, resetSession, savedTracks } from './support/helpers';
import { rendererToken } from './support/scenes';
import { openMorePanel } from './support/studioPanels';

/**
 * Live TTS and voice effects (tracker live-tts-voice-fx; backend services/liveTts.ts, utils/liveAudio.ts,
 * frontend components/studio/voice). Runs against a stand-in voice service (e2e/support/fake-tts-service.cjs,
 * TTS_SERVICE_URL; every line "reads" as a 600 Hz tone).
 *
 * 1. Say on stream: a line with a blocked word is refused and never reaches the voice service; a clean
 *    line plays on the stream renderer (its program meter rises with every voice muted in the Mixer, and
 *    it plays a `tts:` channel), shows in the crew's list, and is in the activity log; a guest is refused
 *    by the API; the burst limit answers 429.
 * 2. Voice effects: a guest cannot pick one until the host allows it; then their "Robot" is labelled on
 *    their tile for the host and in Everyone's sound; withdrawing permission turns it off.
 * 3. The host's own "Higher voice" reaches the recording: their fake mic is a 440 Hz tone, and the stored
 *    mic track has its tone near 587 Hz (five notes up) and far less at 440 Hz.
 *
 * Needs: the stack's storage (MinIO) with R2_* in this process's env, mongosh, ffmpeg; the fake voice
 * service on TTS_FAKE_URL (default http://127.0.0.1:15842).
 */

const FAKE_TTS = process.env.TTS_FAKE_URL ?? 'http://127.0.0.1:15842';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-live-tts-e2e-'));
const MIC = path.join(dir, 'tone-440.wav');
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=90:sample_rate=48000', '-af', 'volume=0.5', '-ac', '1', '-c:a', 'pcm_s16le', MIC]);

test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${MIC}`, '--autoplay-policy=no-user-gesture-required', '--disable-audio-output'],
  },
});

const s3 = new S3Client({ region: 'auto', endpoint: process.env.R2_ENDPOINT, forcePathStyle: true, credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID ?? '', secretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? '' } });

const said = async (): Promise<number> => ((await (await fetch(`${FAKE_TTS}/said`)).json()) as { said: unknown[] }).said.length;
const clean = () => mongo(`db.sessions.updateOne({_id:ObjectId("${E2E.sessionId}")},{$unset:{mix:1,audioReports:1,voiceFx:1}})`);

async function postLine(page: Page, text: string): Promise<number> {
  return page.evaluate(async ({ api, id, text }) => (await fetch(`${api}/api/live-tts/${id}`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, voiceId: 'jenny' }) })).status, { api: API_URL, id: E2E.sessionId, text });
}

async function programPeak(egress: Page, ms = 4000): Promise<number> {
  return egress.evaluate(async (span) => {
    const el = document.querySelector('[data-testid="program-level"]');
    let best = -60;
    const end = Date.now() + span;
    while (Date.now() < end) { best = Math.max(best, Number(el?.getAttribute('data-program-db') ?? -60)); await new Promise((r) => setTimeout(r, 100)); }
    return best;
  }, ms);
}

function bandDb(file: string, hz: number): number {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-ss', '2', '-i', file, '-vn', '-af', `bandpass=f=${hz}:width_type=q:w=30,bandpass=f=${hz}:width_type=q:w=30,volumedetect`, '-f', 'null', '-'], { encoding: 'utf8' });
  const m = /max_volume:\s*(-?[\d.]+|-inf) dB/.exec(r.stderr);
  return !m || m[1] === '-inf' ? -200 : Number(m[1]);
}

test.beforeEach(() => { resetSession(); clean(); });
test.afterAll(() => { clean(); resetSession(); fs.rmSync(dir, { recursive: true, force: true }); });

test('live TTS: moderated, rate-limited, crew only, logged, and heard on stream', async ({ page: host, browser }) => {
  test.setTimeout(600_000);
  await hostEntersStudio(host);
  const hostId = mongo(`print(String(db.users.findOne({email:"${E2E.email}"})._id))`);
  const rctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } });
  const egress = await rctx.newPage();
  await egress.goto(`/egress?url=${encodeURIComponent(LIVEKIT_WS)}&token=${await rendererToken(E2E.sessionId)}`);
  await expect(egress.getByTestId('program-level')).toHaveAttribute('data-via-mix', 'true', { timeout: 60_000 });

  // Only the TTS line in the program: the host's own mic out of it.
  await openMorePanel(host, 'Mixer');
  await host.getByTestId(`mixer-row-${hostId}`).getByRole('button', { name: /^Mute .* in the program$/ }).click();
  await expect.poll(() => mongo(`print(JSON.stringify((db.sessions.findOne({_id:ObjectId("${E2E.sessionId}")}).mix||{}).people||{}))`), { timeout: 15_000 }).toContain('"muted":true');
  await expect.poll(() => programPeak(egress, 2000), { timeout: 30_000 }).toBeLessThan(-45);

  await openMorePanel(host, 'Voice');
  const panel = host.getByTestId('voice-panel');
  await expect(panel.getByRole('region', { name: 'Say on stream' })).toBeVisible({ timeout: 30_000 });
  const before = await said();
  await panel.getByLabel('Line').fill('this show is sh1t');
  await panel.getByRole('button', { name: 'Play on stream' }).click();
  await expect(panel.getByTestId('live-tts-status')).toContainText('blocked word', { timeout: 15_000 });
  expect(await said(), 'a blocked line never reaches the voice service').toBe(before);

  await panel.getByLabel('Line').fill('Welcome back everyone');
  await panel.getByRole('button', { name: 'Play on stream' }).click();
  await expect(panel.getByTestId('live-tts-status')).toHaveText('Playing on stream…', { timeout: 30_000 });
  const peak = await programPeak(egress, 2500);
  const levels = await egress.getByTestId('program-level').getAttribute('data-levels');
  process.stdout.write(`\n[live-tts] program peak ${peak} dB, channels ${levels}\n`);
  expect(levels).toContain('tts:');
  expect(peak, 'the line is heard on stream').toBeGreaterThan(-25);
  await expect(panel.getByTestId('live-tts-log')).toContainText('Welcome back everyone');
  await expect.poll(() => mongo(`print(JSON.stringify(db.activities.find({action:"live.tts_spoken"}).sort({at:-1}).limit(1).toArray()[0]||{}))`), { timeout: 15_000 }).toContain('Welcome back everyone');
  await host.screenshot({ path: test.info().outputPath('say-on-stream.png') });

  // A guest is refused by the server itself, not only by the panel they do not have.
  const { ctx: gctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, 'TTS Guest');
  expect(await postLine(guest, 'hello from a guest'), 'guests cannot speak lines').toBeGreaterThanOrEqual(401);
  expect(await postLine(guest, 'hello from a guest')).toBeLessThan(500);

  // The burst limit: six a minute per person (two used above).
  const codes: number[] = [];
  for (let i = 0; i < 6; i++) codes.push(await postLine(host, `line ${i}`));
  expect(codes, JSON.stringify(codes)).toContain(429);
  await rctx.close();
  await gctx.close();
});

test('voice effects: guests only when allowed, labelled for everyone, and in the recording', async ({ page: host, browser }) => {
  test.setTimeout(600_000);
  await hostEntersStudio(host);
  const { ctx: gctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, 'Fx Guest');
  await bringOn(host, 'Fx Guest');

  await guest.getByRole('tab', { name: 'Voice' }).first().click();
  const gpanel = guest.getByTestId('voice-panel');
  await expect(gpanel.getByTestId('voice-fx-not-allowed')).toBeVisible({ timeout: 30_000 });

  await openMorePanel(host, 'Voice');
  const panel = host.getByTestId('voice-panel');
  await panel.getByTestId('voice-fx-allow').click();
  await expect(panel.getByTestId('voice-fx-allow')).toHaveAttribute('aria-checked', 'true', { timeout: 15_000 });
  await gpanel.getByRole('radio', { name: /^Robot/ }).click({ timeout: 30_000 });
  await expect(gpanel.getByRole('radio', { name: /^Robot/ })).toHaveAttribute('aria-checked', 'true');

  // Labelled for the host on the guest's tile and in Everyone's sound.
  await expect(host.getByTestId('voice-fx-label').filter({ hasText: 'Robot' })).toBeVisible({ timeout: 30_000 });
  const guestRow = panel.locator('[data-testid^="sound-fx-"]').filter({ hasText: 'Robot' });
  await expect(guestRow).toBeVisible();
  await host.screenshot({ path: test.info().outputPath('voice-fx-label.png') });

  // Withdrawn: the guest's effect goes off and the label goes away.
  await panel.getByTestId('voice-fx-allow').click();
  await expect(gpanel.getByTestId('voice-fx-not-allowed')).toBeVisible({ timeout: 15_000 });
  await expect(host.getByTestId('voice-fx-label')).toHaveCount(0, { timeout: 15_000 });
  await gctx.close();

  // The host's own effect is what the recording keeps.
  await panel.getByRole('radio', { name: /^Higher voice/ }).click();
  await expect(host.getByTestId('voice-fx-label').filter({ hasText: 'Higher voice' })).toBeVisible({ timeout: 15_000 });
  const started = Date.now();
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await host.waitForTimeout(10_000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();
  const { status } = await savedTracks(started, 240_000);
  expect(status).toBe('ready');
  const key = mongo(`const r=db.recordings.find({sessionId:ObjectId("${E2E.sessionId}"),createdAt:{$gt:new Date(${started})}}).sort({createdAt:-1}).limit(1).toArray()[0]; const t=db.tracks.findOne({recordingId:r._id,status:"ready",type:"audio",sourceType:"mic"}); print(t?t.s3Key:"")`);
  expect(key).not.toBe('');
  const r = await s3.send(new GetObjectCommand({ Bucket: process.env.R2_BUCKET_NAME ?? '', Key: key }));
  const file = path.join(dir, `mic${path.extname(key) || '.webm'}`);
  fs.writeFileSync(file, Buffer.from(await r.Body!.transformToByteArray()));
  const bands = { at440: bandDb(file, 440), at587: bandDb(file, 587) };
  process.stdout.write(`\n[voice-fx] recorded mic bands ${JSON.stringify(bands)}\n`);
  expect(bands.at587, 'the tone is five notes up in the recording').toBeGreaterThan(bands.at440 + 10);
});
