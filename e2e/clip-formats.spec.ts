import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, mongo, signIn } from './support/helpers';

/**
 * Platform formats on a clip: choose where it goes, see each shape in the
 * preview with the safe-zone guide, get one calm line when it is longer than
 * a platform takes, Trim to fit (the strongest part is kept), then Keep and
 * download one file per shape (checked with ffprobe: size and length).
 *
 * Like clip-review.spec.ts: a 90 second 1280x720 take made here with ffmpeg
 * and added through the Library, a transcript with a hook at 70 s and one
 * 80 second suggested clip written straight to the database. Everything it
 * makes is removed at the end.
 */

test.setTimeout(360_000);

const SHOW = 'E2E clip formats show';
const FILE = path.join(os.tmpdir(), 'e2e-clip-formats.mp4');
const LENGTH = 90;
/** One word a second, word k from k + 0.2 to k + 0.8; the hook and a question at 70-73 s, past the first 60 s. */
const textOf = (k: number) => (k === 70 ? 'nobody' : k === 71 ? 'talks' : k === 72 ? 'about' : k === 73 ? 'this?' : k % 9 === 8 ? 'word.' : 'word');

const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;
const showId = () => mongo(`const p=db.projects.findOne({userId:${user()},name:"${SHOW}"}); print(p?p._id.toString():"")`);
const clip = (id: string) => JSON.parse(mongo(`const c=db.clips.findOne({_id:ObjectId("${id}")}); print(JSON.stringify({start:c.adjustedStartSec??c.startSec,end:c.adjustedEndSec??c.endSec,targets:c.targets??null,status:c.status,renders:(c.renders||[]).map(r=>r.aspect)}))`)) as { start: number; end: number; targets: Array<{ platform: string; aspect: string }> | null; status: string; renders: string[] };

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
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=1280x720:rate=15:duration=${LENGTH}`, '-f', 'lavfi', '-i', `sine=frequency=440:duration=${LENGTH}`,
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
  const words = Array.from({ length: LENGTH - 1 }, (_, k) => `{start:${k + 0.2},end:${k + 0.8},text:"${textOf(k)}"}`).join(',');
  const clipId = mongo(`
    const r=ObjectId("${recId}"); const p=ObjectId("${showId()}"); const u=${user()};
    db.transcripts.deleteMany({recordingId:r});
    db.transcripts.insertOne({recordingId:r,language:"en",duration:${LENGTH},translations:[],generatedAt:new Date(),fullText:"",words:[${words}]});
    print(db.clips.insertOne({recordingId:r,projectId:p,userId:u,startSec:0.2,endSec:80.8,transcript:"Long one",title:"A long moment",score:80,
      signals:{paceRatio:1,hookCount:1,questionCount:1,meanConfidence:0.9,durationSec:80.6},status:"suggested",detectorVersion:"e2e-clip-formats",createdAt:new Date(),updatedAt:new Date()}).insertedId.toString())`);
  return { recId, clipId };
}

type Probe = { format: { duration: string }; streams: Array<{ codec_type: string; width?: number; height?: number }> };
const probe = (url: string): Probe => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-show_entries', 'stream=codec_type,width,height', '-of', 'json', url], { encoding: 'utf8' })) as Probe;

test('choose platforms, see each shape, trim to fit, then download one file per shape', async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard/library');
  await cleanUp(page);
  try {
    const { recId, clipId } = await seed(page);
    await page.goto(`/dashboard/library/rec-${recId}`);
    await page.getByRole('tab', { name: /Moments/ }).click();
    const row = page.getByRole('listitem').filter({ hasText: 'A long moment' });
    await row.getByRole('button', { name: 'Preview' }).click();
    const review = row.getByTestId('clip-review');
    const platforms = review.getByTestId('clip-platforms');
    const shapes = review.getByTestId('clip-shapes');
    const stage = review.getByTestId('clip-stage');
    await expect.poll(() => review.locator('video').evaluate((v: HTMLVideoElement) => v.videoWidth)).toBe(1280);

    // Before anyone chooses: the three vertical apps, one 9:16 shape, no warning (80 s fits them all).
    for (const name of ['TikTok', 'YouTube Shorts', 'Instagram Reels']) await expect(platforms.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(shapes.locator('[data-shape]')).toHaveCount(1);
    // 80 s fits every limit: no warning and no Trim to fit; only TikTok's length tip may show.
    await expect(review.getByRole('button', { name: /Trim to fit/ })).toHaveCount(0);
    await expect(review.getByTestId('clip-length-note').getByRole('status')).toHaveCount(0);

    // Instagram feed: 4:5 by default, 1:1 on request; over its 60 s limit, one calm line.
    await platforms.getByRole('button', { name: 'Instagram feed', exact: true }).click();
    await expect.poll(() => clip(clipId).targets?.find((t) => t.platform === 'instagram')?.aspect).toBe('4:5');
    await expect(review.getByTestId('clip-length-note')).toContainText('Instagram feed takes up to 60 sec. This clip is 1 min 21 sec.');
    await review.getByRole('group', { name: 'Shape for Instagram feed' }).getByRole('button', { name: '1:1' }).click();
    await expect.poll(() => clip(clipId).targets?.find((t) => t.platform === 'instagram')?.aspect).toBe('1:1');
    await expect(shapes.locator('[data-shape]')).toHaveText(['9:16', '1:1']);
    // The server refuses a shape the platform does not take, and the clip is not shortened by choosing.
    expect((await api(page, 'PATCH', `/api/clips/${clipId}/formats`, { targets: [{ platform: 'youtube', aspect: '9:16' }] })).success).toBe(false);
    expect(clip(clipId)).toMatchObject({ start: 0.2, end: 80.8 });

    // Preview toggle: 1:1 is square with no guide; 9:16 shows the safe zone, which can be hidden.
    await shapes.getByRole('button', { name: '1:1', exact: true }).click();
    let box = (await stage.boundingBox())!;
    expect(box.width / box.height).toBeCloseTo(1, 1);
    await expect(review.getByTestId('safe-zone')).toHaveCount(0);
    await shapes.getByRole('button', { name: '9:16', exact: true }).click();
    box = (await stage.boundingBox())!;
    expect(box.width / box.height).toBeCloseTo(9 / 16, 1);
    await expect(review.getByTestId('safe-zone')).toBeVisible();
    await review.getByRole('button', { name: 'Safe zone' }).click();
    await expect(review.getByTestId('safe-zone')).toHaveCount(0);
    await review.getByRole('button', { name: 'Safe zone' }).click();
    await page.screenshot({ path: test.info().outputPath('clip-formats.png') });

    // Trim to fit keeps the strongest part (the hook at 70 s, not the start), never longer than 60 s.
    await review.getByRole('button', { name: 'Trim to fit' }).click();
    await expect(review.getByText('Kept the strongest part.')).toBeVisible();
    const fitted = clip(clipId);
    expect(fitted.end - fitted.start).toBeLessThanOrEqual(60);
    expect(fitted.start).toBeGreaterThan(0.2);
    expect(fitted.start).toBeLessThanOrEqual(70.2);
    expect(fitted.end).toBeGreaterThanOrEqual(73.8);
    await expect(review.getByText('Instagram feed takes up to')).toHaveCount(0);

    // X adds 16:9. Keep makes three files, each its own size and the same length.
    await platforms.getByRole('button', { name: 'X', exact: true }).click();
    await expect(shapes.locator('[data-shape]')).toHaveText(['9:16', '1:1', '16:9']);
    await row.getByRole('button', { name: 'Keep' }).click();
    await expect(row.getByText('Kept and cut')).toBeVisible({ timeout: 240_000 });
    expect(clip(clipId).renders.sort()).toEqual(['16:9', '1:1', '9:16']);
    for (const [shape, w, h] of [['9:16', 1080, 1920], ['1:1', 1080, 1080], ['16:9', 1920, 1080]] as const) {
      await expect(row.getByRole('button', { name: `Download ${shape}` })).toBeVisible();
      const { url } = await api(page, 'GET', `/api/clips/${clipId}/download?aspect=${encodeURIComponent(shape)}`) as { url: string };
      const p = probe(url);
      expect(p.streams.find((x) => x.codec_type === 'video')).toMatchObject({ width: w, height: h });
      expect(Number(p.format.duration)).toBeCloseTo(fitted.end - fitted.start, 0);
    }
    expect((await api(page, 'GET', `/api/clips/${clipId}/download?aspect=4%3A5`)).success).toBe(false);

    // A shape chosen after it was made says so and offers to cut it again (only 4:5 is new).
    await review.getByRole('group', { name: 'Shape for Instagram feed' }).getByRole('button', { name: '4:5' }).click();
    await expect(row.getByText('Cut before your last change')).toBeVisible();
    await row.getByRole('button', { name: 'Cut it again' }).click();
    await expect(row.getByRole('button', { name: 'Download 4:5' })).toBeVisible({ timeout: 240_000 });
  } finally {
    await cleanUp(page);
  }
});
