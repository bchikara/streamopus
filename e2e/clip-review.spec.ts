import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Locator, type Page } from './support/test';
import { E2E, autoTranscriptSettled, mongo, signIn } from './support/helpers';

/**
 * Reviewing a suggested clip before it is made: play it in place, move its
 * start and end by words (buttons and keys), place the crop, reset, then Keep
 * and check the file that comes out (length and shape with ffprobe).
 *
 * Does not use the studio session. The take is a 12 second 1280x720 video
 * made here with ffmpeg and added through the Library; its transcript and two
 * suggested clips are written straight to the database (no transcription
 * service needed). Everything it makes is removed at the end.
 */

const SHOW = 'E2E clip review show';
const FILE = path.join(os.tmpdir(), 'e2e-clip-review.mp4');
const WORDS = ['So', 'here', 'is', 'the', 'thing.', 'Nobody', 'talks', 'about', 'this', 'part.', 'It', 'changes', 'how', 'you', 'work.', 'Try', 'it', 'once', 'and', 'see.', 'That', 'is', 'all.'];
/** Word k is said from 0.4 + k/2 to 0.8 + k/2. */
const startOf = (k: number) => 0.4 + k / 2;
const endOf = (k: number) => 0.8 + k / 2;

const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;
const showId = () => mongo(`const p=db.projects.findOne({userId:${user()},name:"${SHOW}"}); print(p?p._id.toString():"")`);
const clip = (id: string) => JSON.parse(mongo(`const c=db.clips.findOne({_id:ObjectId("${id}")}); print(JSON.stringify({start:c.adjustedStartSec??null,end:c.adjustedEndSec??null,bias:c.cropBias??null,status:c.status,rendered:c.rendered??null}))`)) as { start: number | null; end: number | null; bias: number | null; status: string; rendered: { startSec: number; endSec: number; cropBias: number } | null };

async function api(page: Page, method: string, url: string, body?: unknown) {
  return page.evaluate(async ({ method, url, body }) => {
    const r = await fetch(`${location.protocol}//${location.hostname}:8000${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return r.json();
  }, { method, url, body });
}

async function cleanUp(page: Page) {
  for (let id = showId(), guard = 0; id && guard < 5; id = showId(), guard++) {
    // Deleting the show removes its recordings, their clips and the clip files from storage.
    const recs = mongo(`print(db.recordings.find({projectId:ObjectId("${id}")}).toArray().map(r=>'ObjectId("'+r._id+'")').join(","))`);
    await api(page, 'DELETE', `/api/projects/${id}`);
    if (recs) mongo(`db.clips.deleteMany({recordingId:{$in:[${recs}]}}); db.transcripts.deleteMany({recordingId:{$in:[${recs}]}})`);
  }
}

/** Adds the take through the Library and writes its transcript and two suggested clips. */
async function seed(page: Page): Promise<{ recId: string; first: string; second: string }> {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=12', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12',
    '-c:v', 'libx264', '-g', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', FILE]);
  await page.getByRole('button', { name: 'Add recordings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add recordings' });
  await sheet.getByRole('combobox').first().selectOption('__new__');
  await sheet.getByLabel('Name of the new show').fill(SHOW);
  await sheet.locator('input[type=file]').setInputFiles(FILE);
  await sheet.getByRole('button', { name: /Add 1 file/ }).click();
  await sheet.getByRole('button', { name: 'Done' }).click({ timeout: 60_000 });

  const recId = mongo(`print(db.recordings.findOne({projectId:ObjectId("${showId()}")})._id.toString())`);
  await expect.poll(() => mongo(`print(db.tracks.countDocuments({recordingId:ObjectId("${recId}"),type:"video",status:"ready"}))`), { timeout: 90_000 }).toBe('1');
  // The automatic transcript of the added file finishes first, or it would replace the words written below.
  await autoTranscriptSettled(recId);
  const words = WORDS.map((t, k) => `{start:${startOf(k)},end:${endOf(k)},text:"${t}"}`).join(',');
  const ids = mongo(`
    const r=ObjectId("${recId}"); const p=ObjectId("${showId()}"); const u=${user()};
    db.transcripts.deleteMany({recordingId:r});
    db.transcripts.insertOne({recordingId:r,language:"en",duration:12,translations:[],generatedAt:new Date(),fullText:"",words:[${words}]});
    const mk=(s,e,title,score)=>db.clips.insertOne({recordingId:r,projectId:p,userId:u,startSec:s,endSec:e,transcript:title,title,score,
      signals:{paceRatio:1,hookCount:0,questionCount:0,meanConfidence:0.9,durationSec:e-s},status:"suggested",detectorVersion:"e2e-clip-review",createdAt:new Date(),updatedAt:new Date()}).insertedId.toString();
    print(mk(${startOf(5)},${endOf(12)},"Nobody talks about this part",90)+" "+mk(${startOf(15)},${endOf(22)},"Try it once and see",50))`);
  const [first, second] = ids.split(' ');
  return { recId, first, second };
}

const box = async (l: Locator) => (await l.boundingBox())!;

test('preview a suggested clip, fix its start, end and crop, then make it', async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard/library');
  await cleanUp(page); // leftovers from an interrupted run
  try {
    const { recId, first, second } = await seed(page);
    await page.goto(`/dashboard/library/rec-${recId}`);
    await page.getByRole('tab', { name: /Moments/ }).click();
    const row = page.getByRole('listitem').filter({ hasText: 'Nobody talks about this part' });
    await row.getByRole('button', { name: 'Preview' }).click();
    const review = row.getByTestId('clip-review');
    const video = review.locator('video');

    // The take itself is streamed (no render): the picture loads and the crop frame is 9:16 of it, centred.
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth)).toBe(1280);
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState >= 2 && Math.abs(v.currentTime - 2.9) < 0.1)).toBe(true); // its first frame shows before Play
    const stage = review.getByTestId('clip-stage');
    const frame = review.getByTestId('crop-frame');
    let s = await box(stage);
    let f = await box(frame);
    expect(f.width / s.width).toBeCloseTo((720 * 9) / 16 / 1280, 2);
    expect((f.x - s.x + f.width / 2) / s.width).toBeCloseTo(0.5, 2);
    await expect(review.getByTestId('clip-words').locator('[data-place="in"]')).toHaveCount(8);

    // Plays from the start of the clip and stops at its end, back at the start.
    await video.evaluate((v: HTMLVideoElement) => { const w = window as unknown as { clipMax: number }; w.clipMax = 0; v.addEventListener('timeupdate', () => { w.clipMax = Math.max(w.clipMax, v.currentTime); }); });
    await review.getByRole('button', { name: 'Play the clip' }).click();
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(startOf(5) + 0.5);
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.paused && Math.abs(v.currentTime - 2.9) < 0.1), { timeout: 15_000 }).toBe(true);
    expect(await page.evaluate(() => (window as unknown as { clipMax: number }).clipMax)).toBeLessThan(endOf(12) + 0.3);

    // End: finish the sentence, then one word earlier. Saved by itself; the suggestion is kept.
    await review.getByRole('button', { name: 'Sentence end' }).click();
    await expect.poll(() => clip(first).end).toBe(endOf(14));
    await expect(review.getByTestId('clip-length')).toContainText('4.9 sec');
    await expect(review.getByTestId('clip-length')).toContainText('suggested 3.9 sec');
    await review.getByRole('button', { name: 'End one word earlier' }).click();
    await expect.poll(() => clip(first).end).toBe(endOf(13));

    // Start, by keyboard: left arrow is a word earlier, Shift+right a tenth of a second later.
    await review.getByTestId('clip-start').focus();
    await page.keyboard.press('ArrowLeft');
    await expect.poll(() => clip(first).start).toBe(startOf(4));
    await page.keyboard.press('Shift+ArrowRight');
    await expect.poll(() => clip(first).start).toBe(2.5);
    await expect(review.getByTestId('clip-save')).toHaveText('Saved');
    // The server refuses a range outside the take.
    expect((await api(page, 'PATCH', `/api/clips/${first}/adjust`, { startSec: 5, endSec: 30 })).success).toBe(false);

    // Crop: Right puts the frame flush right; dragging moves it; the 9:16 view is upright.
    await review.getByRole('button', { name: 'Right', exact: true }).click();
    await expect.poll(() => clip(first).bias).toBe(1);
    await stage.scrollIntoViewIfNeeded();
    s = await box(stage); // the page has scrolled since it was first measured
    f = await box(frame);
    expect(f.x + f.width).toBeCloseTo(s.x + s.width, 0);
    await page.mouse.move(s.x + s.width * 0.25, s.y + s.height / 2);
    await page.mouse.down();
    await page.mouse.move(s.x + s.width * 0.3, s.y + s.height / 2, { steps: 4 });
    await page.mouse.up();
    f = await box(frame);
    expect((f.x - s.x + f.width / 2) / s.width).toBeCloseTo(0.3, 1);
    // Frame centred at 30% of the picture: (0.3 - half the frame) / the room it has to move.
    await expect.poll(() => clip(first).bias ?? 1).toBeCloseTo((0.3 - 0.31640625 / 2) / (1 - 0.31640625), 2);
    await review.getByRole('button', { name: '9:16' }).click();
    const upright = await box(stage);
    expect(upright.width / upright.height).toBeCloseTo(9 / 16, 1);
    await review.getByRole('button', { name: 'Whole picture' }).click();

    // Reset goes back to the suggestion and the centre.
    await review.getByRole('button', { name: 'Reset to suggestion' }).click();
    await expect.poll(() => clip(first)).toMatchObject({ start: null, end: null, bias: null });
    await expect(review.getByTestId('clip-length')).toContainText('3.9 sec');

    // The clip to make: whole sentence, crop on the right, and the same crop for the other moment.
    await review.getByRole('button', { name: 'Sentence end' }).click();
    await review.getByRole('button', { name: 'Right', exact: true }).click();
    await review.getByRole('button', { name: 'Use for every moment in this take' }).click();
    await expect.poll(() => clip(second).bias).toBe(1);

    // Keep cuts it with the adjusted values; the row turns into the file by itself.
    await row.getByRole('button', { name: 'Keep' }).click();
    await expect(row.getByText('Kept and cut')).toBeVisible({ timeout: 120_000 });
    await expect(row.getByRole('button', { name: 'Download' })).toBeVisible();
    expect(clip(first).rendered).toEqual({ startSec: startOf(5), endSec: endOf(14), cropBias: 1 });
    const { url } = await api(page, 'GET', `/api/clips/${first}/download`) as { url: string };
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-show_entries', 'stream=codec_type,width,height', '-of', 'json', url], { encoding: 'utf8' })) as { format: { duration: string }; streams: Array<{ codec_type: string; width?: number; height?: number }> };
    expect(Number(probe.format.duration)).toBeCloseTo(endOf(14) - startOf(5), 1);
    expect(probe.streams.find((x) => x.codec_type === 'video')).toMatchObject({ width: 1080, height: 1920 });

    // A change after it is made says so and offers to cut it again.
    await review.getByRole('button', { name: 'End one word earlier' }).click();
    await expect(row.getByText('Cut before your last change')).toBeVisible();
    await expect(row.getByRole('button', { name: 'Cut it again' })).toBeVisible();
  } finally {
    await cleanUp(page);
  }
});

test('the review sheet on Home plays the open moment and takes the keys', async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard/library');
  await cleanUp(page);
  try {
    const { first } = await seed(page);
    await page.goto('/dashboard');
    await page.locator('div.rounded-\\[18px\\]').filter({ hasText: SHOW }).getByRole('button', { name: /Review 2 moments/ }).click();
    const sheet = page.getByRole('dialog', { name: `Moments in ${SHOW}` });
    const review = sheet.getByTestId('clip-review');
    const video = review.locator('video');
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth)).toBe(1280);
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState >= 2 && Math.abs(v.currentTime - 2.9) < 0.1)).toBe(true); // its first frame shows before Play

    // The picture and the words are there at once; the controls unfold from one button.
    await expect(review.getByTestId('clip-words')).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Keep' }).first()).toBeInViewport();
    await review.getByRole('button', { name: 'Change the start, end or crop' }).click();
    await expect(review.getByRole('button', { name: 'Sentence end' })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('review-sheet.png') }); // kept with the results, for a look
    await review.getByRole('button', { name: 'Hide the controls' }).click();
    await sheet.getByRole('heading', { name: SHOW }).click(); // focus back on the sheet, off the button
    // Space plays the open moment and pauses it; O ends the clip at the word being said.
    await page.keyboard.press('Space');
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 15_000 }).toBeGreaterThan(startOf(5) + 0.8);
    await page.keyboard.press('Space');
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
    await video.evaluate((v: HTMLVideoElement) => { v.currentTime = 6.2; });
    await page.keyboard.press('o');
    await expect.poll(() => clip(first).end).not.toBeNull();
    const end = clip(first).end!;
    expect(end).toBe(endOf(11)); // the nearest word's end, not 6.2
    await expect(sheet.getByText('changed by you')).toBeVisible();

    // K keeps it: the change is saved first and the clip is cut from it.
    await page.keyboard.press('k');
    await expect(sheet.getByText('Clip ready')).toBeVisible({ timeout: 120_000 });
    expect(clip(first).rendered).toMatchObject({ startSec: startOf(5), endSec: end });
    await expect(sheet.getByRole('button', { name: 'Download' })).toBeVisible();
  } finally {
    await cleanUp(page);
  }
});
