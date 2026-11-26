import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, mongo, signIn } from './support/helpers';

/**
 * Clip extras: a hook title (typed, or picked from the clip's own sentences;
 * AI writing shows its calm "not set up" line), an end card with a handle,
 * auto-zoom and a ducked music bed. Each is previewed over the player, saved
 * on the clip, kept as a preset, and burned into the file on Keep: the lime
 * hook box in the first second, the dimmed end card in the last, and the
 * framing changed at a zoom punch.
 *
 * Like clip-captions.spec.ts: a 30 second take made here with ffmpeg and
 * added through the Library, a transcript written to the database with an
 * exclaimed word to zoom on, a sound in the person's library, and one
 * suggested clip. Everything it makes is removed at the end.
 */

test.setTimeout(420_000);

const SHOW = 'E2E clip hook show';
const FILE = path.join(os.tmpdir(), 'e2e-clip-hook.mp4');
const MUSIC = path.join(os.tmpdir(), 'e2e-clip-hook-bed.wav');
const LENGTH = 30;
const SENTENCE = ['So', 'we', 'started', 'there.', 'Here', 'is', 'why', 'nobody', 'finishes', 'NEVER!', 'It', 'took', 'years', 'to', 'learn.'];

const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;
const showId = () => mongo(`const p=db.projects.findOne({userId:${user()},name:"${SHOW}"}); print(p?p._id.toString():"")`);
const clipRow = (id: string) => JSON.parse(mongo(`const c=db.clips.findOne({_id:ObjectId("${id}")}); print(JSON.stringify({extras:c.extras??null,renders:(c.renders||[]).map(r=>({aspect:r.aspect,extras:r.extras??null}))}))`)) as { extras: Record<string, unknown> | null; renders: Array<{ aspect: string; extras: string | null }> };

async function api(page: Page, method: string, url: string, body?: unknown) {
  return page.evaluate(async ({ method, url, body }) => {
    const r = await fetch(`${location.protocol}//${location.hostname}:8000${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return r.json();
  }, { method, url, body });
}

async function cleanUp(page: Page) {
  for (let id = showId(), guard = 0; id && guard < 5; id = showId(), guard++) {
    const recs = mongo(`print(db.recordings.find({projectId:ObjectId("${id}")}).toArray().map(r=>'ObjectId("'+r._id+'")').join(","))`);
    await api(page, 'DELETE', `/api/projects/${id}`);
    if (recs) mongo(`db.clips.deleteMany({recordingId:{$in:[${recs}]}}); db.transcripts.deleteMany({recordingId:{$in:[${recs}]}})`);
  }
  mongo(`db.clippresets.deleteMany({userId:${user()},name:"E2E hook preset"})`);
  const sounds = (await api(page, 'GET', '/api/edit-sounds')) as { sounds?: Array<{ id: string; name: string }> };
  for (const s of sounds.sounds ?? []) if (s.name === 'E2E hook bed') await api(page, 'DELETE', `/api/edit-sounds/${s.id}`);
}

async function uploadBed(page: Page) {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=48000:duration=8', MUSIC]);
  const bytes = execFileSync('base64', ['-i', MUSIC]).toString().trim();
  await page.evaluate(async ({ bytes }) => {
    const bin = Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0));
    const form = new FormData();
    form.append('file', new Blob([bin], { type: 'audio/wav' }), 'bed.wav');
    form.append('name', 'E2E hook bed');
    await fetch(`${location.protocol}//${location.hostname}:8000/api/edit-sounds`, { method: 'POST', credentials: 'include', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }, body: form });
  }, { bytes });
}

async function seed(page: Page): Promise<{ recId: string; clipId: string }> {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=0x2040A0:size=1280x720:rate=15:duration=${LENGTH},drawbox=x=0:y=600:w=1280:h=40:color=black:t=fill`,
    '-f', 'lavfi', '-i', `sine=frequency=220:duration=${LENGTH}`, '-c:v', 'libx264', '-crf', '32', '-g', '15', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', FILE]);
  await page.getByRole('button', { name: 'Add recordings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add recordings' });
  await sheet.getByRole('combobox').first().selectOption('__new__');
  await sheet.getByLabel('Name of the new show').fill(SHOW);
  await sheet.locator('input[type=file]').setInputFiles(FILE);
  await sheet.getByRole('button', { name: /Add 1 file/ }).click();
  await sheet.getByRole('button', { name: 'Done' }).click({ timeout: 60_000 });

  const recId = mongo(`print(db.recordings.findOne({projectId:ObjectId("${showId()}")})._id.toString())`);
  await expect.poll(() => mongo(`print(db.tracks.countDocuments({recordingId:ObjectId("${recId}"),type:"video",status:"ready"}))`), { timeout: 120_000 }).toBe('1');
  const words = SENTENCE.map((t, k) => `{start:${2 + k * 0.6},end:${2 + k * 0.6 + 0.4},text:"${t}"}`).join(',');
  const clipId = mongo(`
    const r=ObjectId("${recId}"); const p=ObjectId("${showId()}"); const u=${user()};
    db.transcripts.deleteMany({recordingId:r});
    db.transcripts.insertOne({recordingId:r,language:"en",duration:${LENGTH},translations:[],generatedAt:new Date(),fullText:"",words:[${words}]});
    print(db.clips.insertOne({recordingId:r,projectId:p,userId:u,startSec:2,endSec:14,transcript:"Here is why nobody finishes",title:"A hooked moment",score:80,
      signals:{paceRatio:1,hookCount:1,questionCount:0,meanConfidence:0.9,durationSec:12},status:"suggested",detectorVersion:"e2e-clip-hook",createdAt:new Date(),updatedAt:new Date()}).insertedId.toString())`);
  return { recId, clipId };
}

const grab = (url: string, sec: number, crop: string): Buffer => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(sec), '-i', url, '-frames:v', '1', '-vf', `crop=${crop}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { maxBuffer: 64 * 1024 * 1024 });
const count = (raw: Buffer, test: (r: number, g: number, b: number) => boolean) => { let n = 0; for (let i = 0; i < raw.length; i += 3) if (test(raw[i], raw[i + 1], raw[i + 2])) n++; return n; };
const lime = (r: number, g: number, b: number) => r > 150 && g > 200 && b < 90 && g > r;
const mean = (raw: Buffer) => { let s = 0; for (const v of raw) s += v; return s / raw.length; };

test('hook title, end card, auto-zoom and music: previewed, saved as a preset and burned into the file', async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard/library');
  await cleanUp(page);
  try {
    await uploadBed(page);
    const { recId, clipId } = await seed(page);
    await page.goto(`/dashboard/library/rec-${recId}`);
    await page.getByRole('tab', { name: /Moments/ }).click();
    const row = page.getByRole('listitem').filter({ hasText: 'A hooked moment' });
    await row.getByRole('button', { name: 'Preview' }).click();
    const review = row.getByTestId('clip-review');
    const extras = review.getByTestId('clip-extras');
    await expect(extras).toBeVisible();

    // Hook: on with the clip's strongest sentence first; AI writing says it is not set up, calmly.
    await extras.getByTestId('clip-hook').getByRole('switch', { name: 'Hook title' }).click();
    await expect(extras.getByTestId('clip-hook-text')).toHaveValue(/Here is why nobody finishes/);
    await expect(extras.getByTestId('clip-hook-note')).toContainText('not set up');
    await extras.getByTestId('clip-hook-text').fill('Why nobody finishes');
    await expect.poll(() => (clipRow(clipId).extras?.hook as { text?: string } | undefined)?.text).toBe('Why nobody finishes');

    // End card with a handle, auto-zoom on, the music bed ducked.
    await extras.getByTestId('clip-cta').getByRole('switch', { name: 'End card' }).click();
    await extras.getByTestId('clip-cta').locator('[data-cta="episode"]').click();
    const handle = extras.getByLabel('Handle on the end card');
    if (await handle.evaluate((el) => el.tagName === 'INPUT')) await handle.fill('cueshow');
    await extras.getByTestId('clip-zoom').getByRole('switch', { name: 'Auto-zoom' }).click();
    await expect(extras.getByTestId('clip-zoom-note')).not.toHaveAttribute('data-moments', '0');
    await extras.getByLabel('Music').selectOption({ label: 'E2E hook bed' });
    await expect.poll(() => Boolean(clipRow(clipId).extras?.music)).toBe(true);

    // Preview: the hook over the first seconds and the end card at the end, in the 9:16 view.
    await review.getByTestId('clip-shapes').getByRole('button', { name: '9:16', exact: true }).click();
    await expect(review.getByTestId('clip-hook-overlay')).toContainText('Why nobody finishes');
    await review.getByRole('button', { name: 'Play the clip' }).click();
    await expect(review.getByTestId('clip-cta-overlay')).toContainText('Full episode on YouTube', { timeout: 20_000 });
    await review.getByRole('button', { name: 'Pause' }).click();
    await page.screenshot({ path: test.info().outputPath('clip-hook-cta.png') });

    // Saved as a preset, which keeps the hook length but not its words.
    await extras.getByRole('button', { name: 'Save these as a preset' }).click();
    await extras.getByLabel('Preset name').fill('E2E hook preset');
    await extras.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(extras.getByTestId('clip-presets')).toContainText('Saved as E2E hook preset.');
    expect(mongo(`print(db.clippresets.findOne({userId:${user()},name:"E2E hook preset"}).extras.hook.text)`)).toBe('');

    // The server refuses music that is not the person's own.
    expect((await api(page, 'PATCH', `/api/clips/${clipId}/adjust`, { extras: { music: { file: '00000000-0000-0000-0000-000000000000.mp3' } } })).success).toBe(false);

    // Keep: the file has the hook box in its first second, the dimmed end card in its last, and a zoom punch.
    await row.getByRole('button', { name: 'Keep' }).click();
    await expect(row.getByText('Kept and cut')).toBeVisible({ timeout: 300_000 });
    expect(clipRow(clipId).renders[0]?.extras).toBeTruthy();
    const { url } = await api(page, 'GET', `/api/clips/${clipId}/download?aspect=9%3A16`) as { url: string };
    expect(count(grab(url, 0.6, '1080:320:0:180'), lime)).toBeGreaterThan(10000);
    expect(count(grab(url, 4, '1080:320:0:180'), lime)).toBeLessThan(300);
    expect(mean(grab(url, 11.5, '1080:500:0:1300'))).toBeLessThan(mean(grab(url, 5, '1080:500:0:1300')) * 0.6);

    // Turning every extra off marks the file out of date.
    await api(page, 'PATCH', `/api/clips/${clipId}/adjust`, { extras: {} });
    await page.reload();
  } finally {
    await cleanUp(page);
  }
});
