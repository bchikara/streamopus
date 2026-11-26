import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, mongo, signIn } from './support/helpers';

/**
 * Auto-frame faces in a vertical clip.
 *
 * A 30 second 1280x720 take made here with ffmpeg: one skin-coloured "face" on a dark background,
 * on the left until 12 s, moving across to the right by 13 s. It is added through the Library and
 * the server finds the face itself (YuNet when SUBJECT_PYTHON has OpenCV and sees it, else the skin
 * fallback). The suggested clip runs from 5 s to 25 s.
 *
 *  - The review shows "Auto-frame faces" off by default (one person: no Follow the speaker), with
 *    the fixed crop controls.
 *  - On: it is saved, the status line says it keeps the face in frame, the fixed crop controls step
 *    aside, and the 9:16 preview's crop sits left early and right late.
 *  - Keep makes a 9:16 file cut with it whose middle is the face early and late.
 *  - Off again is saved, and Reset turns it off.
 *
 * Everything it makes is removed at the end.
 */

test.setTimeout(420_000);

const SHOW = 'E2E clip auto-frame show';
const FILE = path.join(os.tmpdir(), 'e2e-clip-auto-frame.mp4');
const LENGTH = 30;
const SKIN = [224, 172, 140];

const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;
const showId = () => mongo(`const p=db.projects.findOne({userId:${user()},name:"${SHOW}"}); print(p?p._id.toString():"")`);
const clip = (id: string) => JSON.parse(mongo(`const c=db.clips.findOne({_id:ObjectId("${id}")}); print(JSON.stringify({autoFrame:c.autoFrame??null,engine:c.autoFrameCache?c.autoFrameCache.engine:null,status:c.status,renders:(c.renders||[]).map(r=>({aspect:r.aspect,autoFrame:r.autoFrame??null,keys:(r.frameKeys||[]).length}))}))`)) as {
  autoFrame: boolean | null; engine: string | null; status: string; renders: Array<{ aspect: string; autoFrame: boolean | null; keys: number }>;
};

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
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `color=c=0x1E2A3A:size=1280x720:rate=15:duration=${LENGTH}`,
    '-f', 'lavfi', '-i', `color=c=0xE0AC8C:size=120x170:rate=15:duration=${LENGTH}`,
    '-f', 'lavfi', '-i', `sine=frequency=330:duration=${LENGTH}`,
    '-filter_complex', "[0:v][1:v]overlay=x='if(lt(t,12),200,if(lt(t,13),200+(t-12)*760,960))':y=220[v]",
    '-map', '[v]', '-map', '2:a', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '15', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '32k', '-shortest', '-movflags', '+faststart', FILE]);
  await page.getByRole('button', { name: 'Add recordings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add recordings' });
  await sheet.getByRole('combobox').first().selectOption('__new__');
  await sheet.getByLabel('Name of the new show').fill(SHOW);
  await sheet.locator('input[type=file]').setInputFiles(FILE);
  await sheet.getByRole('button', { name: /Add 1 file/ }).click();
  await sheet.getByRole('button', { name: 'Done' }).click({ timeout: 120_000 });

  const recId = mongo(`print(db.recordings.findOne({projectId:ObjectId("${showId()}")})._id.toString())`);
  await expect.poll(() => mongo(`print(db.tracks.countDocuments({recordingId:ObjectId("${recId}"),type:"video",status:"ready",width:{$gt:0}}))`), { timeout: 180_000 }).toBe('1');
  const words = Array.from({ length: LENGTH - 1 }, (_, k) => `{start:${k + 0.2},end:${k + 0.8},text:"${k % 9 === 8 ? 'word.' : 'word'}"}`).join(',');
  const clipId = mongo(`
    const r=ObjectId("${recId}"); const p=ObjectId("${showId()}"); const u=${user()};
    db.transcripts.deleteMany({recordingId:r});
    db.transcripts.insertOne({recordingId:r,language:"en",duration:${LENGTH},translations:[],generatedAt:new Date(),fullText:"",words:[${words}]});
    print(db.clips.insertOne({recordingId:r,projectId:p,userId:u,startSec:5.2,endSec:24.8,transcript:"One person",title:"One person walks across",score:80,
      signals:{paceRatio:1,hookCount:1,questionCount:0,meanConfidence:0.9,durationSec:19.6},status:"suggested",detectorVersion:"e2e-clip-auto-frame",createdAt:new Date(),updatedAt:new Date()}).insertedId.toString())`);
  return { recId, clipId };
}

/** Average [r, g, b] of a square in the middle of a 1080x1920 frame of the file at `url`, at `sec`. */
function middle(url: string, sec: number): number[] {
  const raw = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(sec), '-i', url, '-frames:v', '1', '-vf', 'crop=40:40:520:940,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  return [raw[0], raw[1], raw[2]];
}
const isFace = (c: number[]) => c.every((v, i) => Math.abs(v - SKIN[i]) < 35);

test('auto-frame faces keeps the face in a vertical clip, in the preview and the file', async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard/library');
  await cleanUp(page);
  try {
    const { recId, clipId } = await seed(page);
    await page.goto(`/dashboard/library/rec-${recId}`);
    await page.getByRole('tab', { name: /Moments/ }).click();
    const row = page.getByRole('listitem').filter({ hasText: 'One person walks across' });
    await row.getByRole('button', { name: 'Preview' }).click();
    const review = row.getByTestId('clip-review');
    const stage = review.getByTestId('clip-stage');
    const frameSwitch = review.getByRole('switch', { name: 'Auto-frame faces' });
    await expect.poll(() => review.locator('video').evaluate((v: HTMLVideoElement) => v.videoWidth)).toBe(1280);

    // Off by default; the fixed crop controls are there.
    await expect(frameSwitch).toHaveAttribute('aria-checked', 'false');
    await expect(review.getByRole('group', { name: /Crop for/ })).toBeVisible();

    // On: saved, the faces are found, the controls step aside.
    await frameSwitch.click();
    await expect(frameSwitch).toHaveAttribute('aria-checked', 'true');
    await expect.poll(() => clip(clipId).autoFrame).toBe(true);
    await expect(review.getByTestId('clip-auto-frame-note')).toHaveText('Keeps the face in frame as it moves.', { timeout: 60_000 });
    await expect(review.getByRole('group', { name: /Crop for/ })).toHaveCount(0);
    await expect(stage).toHaveAttribute('data-auto-frame', 'true');
    expect(clip(clipId).engine).not.toBeNull();

    // The 9:16 preview's crop sits left before the move and right after it.
    await review.getByTestId('clip-shapes').getByRole('button', { name: '9:16', exact: true }).click();
    const biasAt = async (sec: number) => {
      await review.locator('video').evaluate((v: HTMLVideoElement, s: number) => { v.currentTime = s; }, sec);
      await expect.poll(() => review.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(sec - 0.5);
      await review.getByRole('button', { name: 'Play the clip' }).click();
      await page.waitForTimeout(400);
      await review.getByRole('button', { name: 'Pause' }).click();
      return Number(await stage.getAttribute('data-bias'));
    };
    expect(await biasAt(7)).toBeLessThan(0.3);
    expect(await biasAt(22)).toBeGreaterThan(0.7);
    await page.screenshot({ path: test.info().outputPath('clip-auto-frame.png') });

    // Keep: the 9:16 file is cut with it; the face is in the middle early and late.
    await row.getByRole('button', { name: 'Keep' }).click();
    await expect(row.getByText('Kept and cut')).toBeVisible({ timeout: 240_000 });
    const made = clip(clipId).renders.find((r) => r.aspect === '9:16');
    expect(made).toMatchObject({ autoFrame: true });
    expect(made?.keys).toBeGreaterThan(1);
    const { url } = await api(page, 'GET', `/api/clips/${clipId}/download?aspect=9%3A16`) as { url: string };
    expect(isFace(middle(url, 2))).toBe(true);
    expect(isFace(middle(url, 17))).toBe(true);

    // Off again is saved; Reset leaves it off.
    await frameSwitch.click();
    await expect(frameSwitch).toHaveAttribute('aria-checked', 'false');
    await expect.poll(() => clip(clipId).autoFrame).toBe(null);
    await expect(review.getByRole('group', { name: /Crop for/ })).toBeVisible();
    // Reset turns it off too (it is not the default).
    await frameSwitch.click();
    await expect.poll(() => clip(clipId).autoFrame).toBe(true);
    await review.getByRole('button', { name: /Reset/ }).click();
    await expect(frameSwitch).toHaveAttribute('aria-checked', 'false');
    await expect.poll(() => clip(clipId).autoFrame).toBe(null);
  } finally {
    await cleanUp(page);
  }
});
