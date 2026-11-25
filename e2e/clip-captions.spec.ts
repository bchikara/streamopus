import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, mongo, signIn } from './support/helpers';

/**
 * Animated captions on a clip: choose a style in the review, see it drawn
 * over the preview with the spoken word lit up (the same phrases the file
 * gets), Keep, and find the captions burned into the downloaded file (the
 * caption band holds white text and the lime #C7F000 of the spoken word, and
 * the lit word moves as it is spoken). Changing the style afterwards marks the file out
 * of date and Cut it again makes it with the new style.
 *
 * Like clip-formats.spec.ts: a 30 second dark 1280x720 take made here with
 * ffmpeg and added through the Library, a transcript written straight to the
 * database and one suggested clip. Everything it makes is removed at the end.
 */

test.setTimeout(360_000);

const SHOW = 'E2E clip captions show';
const FILE = path.join(os.tmpdir(), 'e2e-clip-captions.mp4');
const LENGTH = 30;
/** Sentences of five words, a word every 0.5 s from 2 s; each sentence ends with a full stop. */
const textOf = (k: number) => (['Nobody', 'talks', 'about', 'this', 'part.'][k % 5]);

const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;
const showId = () => mongo(`const p=db.projects.findOne({userId:${user()},name:"${SHOW}"}); print(p?p._id.toString():"")`);
const clip = (id: string) => JSON.parse(mongo(`const c=db.clips.findOne({_id:ObjectId("${id}")}); print(JSON.stringify({status:c.status,captionStyle:c.captionStyle??null,renders:(c.renders||[]).map(r=>({aspect:r.aspect,captions:r.captions??null}))}))`)) as { status: string; captionStyle: string | null; renders: Array<{ aspect: string; captions: string | null }> };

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
}

async function seed(page: Page): Promise<{ recId: string; clipId: string }> {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=0x202020:size=1280x720:rate=15:duration=${LENGTH}`, '-f', 'lavfi', '-i', `sine=frequency=440:duration=${LENGTH}`,
    '-c:v', 'libx264', '-crf', '32', '-g', '15', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', FILE]);
  await page.getByRole('button', { name: 'Add recordings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add recordings' });
  await sheet.getByRole('combobox').first().selectOption('__new__');
  await sheet.getByLabel('Name of the new show').fill(SHOW);
  await sheet.locator('input[type=file]').setInputFiles(FILE);
  await sheet.getByRole('button', { name: /Add 1 file/ }).click();
  await sheet.getByRole('button', { name: 'Done' }).click({ timeout: 60_000 });

  const recId = mongo(`print(db.recordings.findOne({projectId:ObjectId("${showId()}")})._id.toString())`);
  await expect.poll(() => mongo(`print(db.tracks.countDocuments({recordingId:ObjectId("${recId}"),type:"video",status:"ready"}))`), { timeout: 120_000 }).toBe('1');
  const words = Array.from({ length: 50 }, (_, k) => `{start:${2 + k * 0.5},end:${2 + k * 0.5 + 0.4},text:"${textOf(k)}"}`).join(',');
  const clipId = mongo(`
    const r=ObjectId("${recId}"); const p=ObjectId("${showId()}"); const u=${user()};
    db.transcripts.deleteMany({recordingId:r});
    db.transcripts.insertOne({recordingId:r,language:"en",duration:${LENGTH},translations:[],generatedAt:new Date(),fullText:"",words:[${words}]});
    print(db.clips.insertOne({recordingId:r,projectId:p,userId:u,startSec:2,endSec:12.4,transcript:"Nobody talks about this part.",title:"A captioned moment",score:80,
      signals:{paceRatio:1,hookCount:1,questionCount:0,meanConfidence:0.9,durationSec:10.4},status:"suggested",detectorVersion:"e2e-clip-captions",createdAt:new Date(),updatedAt:new Date()}).insertedId.toString())`);
  return { recId, clipId };
}

/** RGB of the caption band of a 1080x1920 file at `sec`: the lower middle, above the platform buttons. */
const band = (url: string, sec: number): Buffer => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(sec), '-i', url, '-frames:v', '1', '-vf', 'crop=1080:420:0:1000', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { maxBuffer: 32 * 1024 * 1024 });
const count = (raw: Buffer, test: (r: number, g: number, b: number) => boolean) => { let n = 0; for (let i = 0; i < raw.length; i += 3) if (test(raw[i], raw[i + 1], raw[i + 2])) n++; return n; };
const white = (r: number, g: number, b: number) => r > 200 && g > 200 && b > 200;
const lime = (r: number, g: number, b: number) => r > 150 && g > 200 && b < 90 && g > r;

test('choose animated captions, preview them, and find them burned into the file', async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard/library');
  await cleanUp(page);
  try {
    const { recId, clipId } = await seed(page);
    await page.goto(`/dashboard/library/rec-${recId}`);
    await page.getByRole('tab', { name: /Moments/ }).click();
    const row = page.getByRole('listitem').filter({ hasText: 'A captioned moment' });
    await row.getByRole('button', { name: 'Preview' }).click();
    const review = row.getByTestId('clip-review');
    const picker = review.getByTestId('clip-captions').getByRole('group', { name: 'Captions' });
    await expect.poll(() => review.locator('video').evaluate((v: HTMLVideoElement) => v.videoWidth)).toBe(1280);

    // Off by default: no overlay, and the file is made without captions.
    await expect(picker.getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
    await expect(review.getByTestId('clip-captions-overlay')).toHaveCount(0);
    for (const name of ['Bold pop', 'Karaoke', 'Clean', 'Boxed']) await expect(picker.getByRole('button', { name })).toBeVisible();

    // Bold pop: saved on the clip and drawn over the 9:16 view, the spoken word moving as it plays.
    await picker.getByRole('button', { name: 'Bold pop' }).click();
    await expect.poll(() => clip(clipId).captionStyle).toBe('bold-pop');
    await review.getByTestId('clip-shapes').getByRole('button', { name: '9:16', exact: true }).click();
    const overlay = review.getByTestId('clip-captions-overlay');
    await expect(overlay).toHaveAttribute('data-style', 'bold-pop');
    await review.getByRole('button', { name: 'Play the clip' }).click();
    await expect(overlay).not.toHaveAttribute('data-cue', '-1', { timeout: 5_000 });
    await expect(overlay).toContainText('NOBODY');
    const firstActive = await overlay.getAttribute('data-active');
    await expect.poll(() => overlay.getAttribute('data-active'), { timeout: 5_000 }).not.toBe(firstActive);
    const litColour = await overlay.locator(`[data-word="${await overlay.getAttribute('data-active')}"]`).evaluate((el) => getComputedStyle(el).color);
    expect(litColour).toBe('rgb(199, 240, 0)');
    // Phrases are at most two lines of five words.
    expect(await overlay.locator('[data-word]').count()).toBeLessThanOrEqual(10);
    await review.getByRole('button', { name: 'Pause' }).click();
    await page.screenshot({ path: test.info().outputPath('clip-captions.png') });

    // The server refuses an unknown style.
    expect((await api(page, 'PATCH', `/api/clips/${clipId}/adjust`, { captions: 'neon' })).success).toBe(false);

    // Keep: the 9:16 file carries the captions, white text with the lime spoken word, which moves as words are spoken.
    // Every phrase here is the same five words, so compare two words of one phrase (Nobody at 0.3 s, about at 1.3 s).
    await row.getByRole('button', { name: 'Keep' }).click();
    await expect(row.getByText('Kept and cut')).toBeVisible({ timeout: 240_000 });
    expect(clip(clipId).renders).toEqual([{ aspect: '9:16', captions: 'bold-pop' }]);
    const { url } = await api(page, 'GET', `/api/clips/${clipId}/download?aspect=9%3A16`) as { url: string };
    const early = band(url, 0.3);
    const later = band(url, 1.3);
    expect(count(early, white)).toBeGreaterThan(1500);
    expect(count(early, lime)).toBeGreaterThan(200);
    let changed = 0;
    for (let i = 0; i < early.length; i++) changed += Math.abs(early[i] - later[i]);
    expect(changed / early.length).toBeGreaterThan(2);

    // Another style after making it: out of date, Cut it again makes it with Karaoke.
    await picker.getByRole('button', { name: 'Karaoke' }).click();
    await expect(row.getByText('Cut before your last change')).toBeVisible();
    await row.getByRole('button', { name: 'Cut it again' }).click();
    await expect.poll(() => clip(clipId).renders[0]?.captions, { timeout: 240_000 }).toBe('karaoke');

    // Off again: out of date once more; the overlay goes away.
    await picker.getByRole('button', { name: 'Off' }).click();
    await expect(review.getByTestId('clip-captions-overlay')).toHaveCount(0);
    await expect.poll(() => clip(clipId).captionStyle).toBe(null);
    await expect(row.getByText('Cut before your last change')).toBeVisible();
  } finally {
    await cleanUp(page);
  }
});
