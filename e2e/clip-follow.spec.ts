import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, autoTranscriptSettled, mongo, signIn } from './support/helpers';

/**
 * Follow the speaker and longer clips.
 *
 * A 9 minute 1280x720 take made here with ffmpeg (a red box on the left, a
 * blue box on the right) is added through the Library. The face finder's
 * samples are written straight to the database (the red face is the larger
 * one for the first half of the take, the blue one after), so the crop must
 * move from left to right. The suggested clip runs from 230 s to 250 s.
 *
 *  - The review shows "Follow the speaker" on by default for 9:16; the 9:16
 *    preview's crop position moves between an early and a late moment; off
 *    brings back the fixed crop controls and is saved; Reset turns it back on.
 *  - Keep makes a 9:16 file whose middle is red early and blue late.
 *  - Longer clips: 8 minutes is refused for the default vertical apps (3 min)
 *    and accepted once only TikTok and LinkedIn are chosen (10 min); 11 min
 *    is always refused. Adding Shorts brings the 3 min warning and Trim to fit.
 *
 * Everything it makes is removed at the end.
 */

test.setTimeout(600_000);

const SHOW = 'E2E clip follow show';
const FILE = path.join(os.tmpdir(), 'e2e-clip-follow.mp4');
const LENGTH = 540;
const SWITCH_AT = 240;

const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;
const showId = () => mongo(`const p=db.projects.findOne({userId:${user()},name:"${SHOW}"}); print(p?p._id.toString():"")`);
const clip = (id: string) => JSON.parse(mongo(`const c=db.clips.findOne({_id:ObjectId("${id}")}); print(JSON.stringify({start:c.adjustedStartSec??c.startSec,end:c.adjustedEndSec??c.endSec,follow:c.follow??null,status:c.status,renders:(c.renders||[]).map(r=>({aspect:r.aspect,follow:r.follow??null,keys:(r.followKeys||[]).length}))}))`)) as {
  start: number; end: number; follow: boolean | null; status: string; renders: Array<{ aspect: string; follow: boolean | null; keys: number }>;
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
    if (recs) mongo(`db.clips.deleteMany({recordingId:{$in:[${recs}]}}); db.transcripts.deleteMany({recordingId:{$in:[${recs}]}}); db.footagejobs.deleteMany({recordingId:{$in:[${recs}]}})`);
  }
}

/** Face samples 3 a second: [t, [[cx, cy, w, h]...], null]; the larger face is the one framed. */
function samples(): string {
  const out: string[] = [];
  for (let i = 0; i < LENGTH * 3; i++) {
    const t = i / 3;
    const [left, right] = t < SWITCH_AT ? [0.2, 0.12] : [0.12, 0.2];
    out.push(`[${t.toFixed(3)},[[0.25,0.5,${left},${left * 1.5}],[0.75,0.5,${right},${right * 1.5}]],null]`);
  }
  return out.join(',');
}

async function seed(page: Page): Promise<{ recId: string; clipId: string }> {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=black:size=1280x720:rate=5:duration=${LENGTH}`, '-f', 'lavfi', '-i', `sine=frequency=440:duration=${LENGTH}`,
    '-vf', 'drawbox=x=220:y=210:w=200:h=300:color=red:t=fill,drawbox=x=860:y=210:w=200:h=300:color=blue:t=fill',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '35', '-g', '10', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '32k', '-shortest', '-movflags', '+faststart', FILE]);
  await page.getByRole('button', { name: 'Add recordings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add recordings' });
  await sheet.getByRole('combobox').first().selectOption('__new__');
  await sheet.getByLabel('Name of the new show').fill(SHOW);
  await sheet.locator('input[type=file]').setInputFiles(FILE);
  await sheet.getByRole('button', { name: /Add 1 file/ }).click();
  await sheet.getByRole('button', { name: 'Done' }).click({ timeout: 120_000 });

  const recId = mongo(`print(db.recordings.findOne({projectId:ObjectId("${showId()}")})._id.toString())`);
  await expect.poll(() => mongo(`print(db.tracks.countDocuments({recordingId:ObjectId("${recId}"),type:"video",status:"ready",width:{$gt:0}}))`), { timeout: 180_000 }).toBe('1');
  // The automatic transcript of the added file finishes first, or it would replace the words written below.
  await autoTranscriptSettled(recId);
  const words = Array.from({ length: LENGTH - 1 }, (_, k) => `{start:${k + 0.2},end:${k + 0.8},text:"${k % 9 === 8 ? 'word.' : 'word'}"}`).join(',');
  const clipId = mongo(`
    const r=ObjectId("${recId}"); const p=ObjectId("${showId()}"); const u=${user()};
    const tr=db.tracks.findOne({recordingId:r,type:"video",status:"ready"});
    db.footagejobs.deleteMany({trackId:tr._id});
    db.footagejobs.insertOne({trackId:tr._id,recordingId:r,kind:"subject",engine:"subject-1",sourceKey:tr.s3Key,status:"ready",progress:1,samples:[${samples()}],sampleFps:3,durationSec:${LENGTH},beatAt:new Date(),createdAt:new Date(),updatedAt:new Date()});
    db.transcripts.deleteMany({recordingId:r});
    db.transcripts.insertOne({recordingId:r,language:"en",duration:${LENGTH},translations:[],generatedAt:new Date(),fullText:"",words:[${words}]});
    print(db.clips.insertOne({recordingId:r,projectId:p,userId:u,startSec:230.2,endSec:250.8,transcript:"Two people",title:"Two people talk",score:80,
      signals:{paceRatio:1,hookCount:1,questionCount:0,meanConfidence:0.9,durationSec:20.6},status:"suggested",detectorVersion:"e2e-clip-follow",createdAt:new Date(),updatedAt:new Date()}).insertedId.toString())`);
  return { recId, clipId };
}

/** Average [r, g, b] of a square in the middle of a frame of the file at `url`, at `sec`. */
function middle(url: string, sec: number): number[] {
  const raw = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(sec), '-i', url, '-frames:v', '1', '-vf', 'crop=60:60:510:930,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  return [raw[0], raw[1], raw[2]];
}

test('follow the speaker in a vertical clip, and clips up to 10 minutes for long-form platforms', async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard/library');
  await cleanUp(page);
  try {
    const { recId, clipId } = await seed(page);
    await page.goto(`/dashboard/library/rec-${recId}`);
    await page.getByRole('tab', { name: /Moments/ }).click();
    const row = page.getByRole('listitem').filter({ hasText: 'Two people talk' });
    await row.getByRole('button', { name: 'Preview' }).click();
    const review = row.getByTestId('clip-review');
    const stage = review.getByTestId('clip-stage');
    const followSwitch = review.getByRole('switch', { name: 'Follow the speaker' });
    await expect.poll(() => review.locator('video').evaluate((v: HTMLVideoElement) => v.videoWidth)).toBe(1280);

    // On by default (two people in the picture); the fixed crop controls step aside.
    await expect(followSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(review.getByRole('group', { name: /Crop for/ })).toHaveCount(0);
    await expect(stage).toHaveAttribute('data-following', 'true');

    // The 9:16 preview's crop sits left before the switch and right after it.
    await review.getByTestId('clip-shapes').getByRole('button', { name: '9:16', exact: true }).click();
    const biasAt = async (sec: number) => {
      await review.locator('video').evaluate((v: HTMLVideoElement, s: number) => { v.currentTime = s; }, sec);
      await expect.poll(() => review.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(sec - 0.5);
      await review.getByRole('button', { name: 'Play the clip' }).click();
      await page.waitForTimeout(400);
      await review.getByRole('button', { name: 'Pause' }).click();
      return Number(await stage.getAttribute('data-bias'));
    };
    expect(await biasAt(232)).toBeLessThan(0.3);
    expect(await biasAt(248)).toBeGreaterThan(0.7);
    await page.screenshot({ path: test.info().outputPath('clip-follow.png') });

    // Off: one fixed crop, the controls come back, and it is saved.
    await followSwitch.click();
    await expect(followSwitch).toHaveAttribute('aria-checked', 'false');
    await expect(review.getByRole('group', { name: /Crop for/ })).toBeVisible();
    await expect.poll(() => clip(clipId).follow).toBe(false);
    await expect(stage).not.toHaveAttribute('data-following', 'true');
    // Reset goes back to the default (on).
    await review.getByRole('button', { name: /Reset/ }).click();
    await expect(followSwitch).toHaveAttribute('aria-checked', 'true');
    await expect.poll(() => clip(clipId).follow).toBe(null);

    // Keep: the 9:16 file follows (red in the middle early, blue late).
    await row.getByRole('button', { name: 'Keep' }).click();
    await expect(row.getByText('Kept and cut')).toBeVisible({ timeout: 240_000 });
    const made = clip(clipId).renders.find((r) => r.aspect === '9:16');
    expect(made).toMatchObject({ follow: true });
    expect(made?.keys).toBeGreaterThan(1);
    const { url } = await api(page, 'GET', `/api/clips/${clipId}/download?aspect=9%3A16`) as { url: string };
    const early = middle(url, 2);
    const late = middle(url, 18);
    expect(early[0]).toBeGreaterThan(150);
    expect(late[2]).toBeGreaterThan(150);

    // Longer clips: 8 minutes needs long-form platforms only.
    expect((await api(page, 'PATCH', `/api/clips/${clipId}/adjust`, { startSec: 10, endSec: 490 })).success).toBe(false);
    expect((await api(page, 'PATCH', `/api/clips/${clipId}/formats`, { targets: [{ platform: 'tiktok' }, { platform: 'linkedin', aspect: '1:1' }] })).success).toBe(true);
    expect((await api(page, 'PATCH', `/api/clips/${clipId}/adjust`, { startSec: 10, endSec: 490 })).success).toBe(true);
    expect((await api(page, 'PATCH', `/api/clips/${clipId}/adjust`, { startSec: 0, endSec: 661 })).success).toBe(false);
    expect(clip(clipId)).toMatchObject({ start: 10, end: 490 });
    const review8 = await api(page, 'GET', `/api/clips/${clipId}/review`) as { limits: { maxSec: number } };
    expect(review8.limits.maxSec).toBe(600);

    // Adding Shorts: one calm line about its 3 minutes, and Trim to fit brings it under.
    await row.getByRole('button', { name: 'Close preview' }).click();
    await row.getByRole('button', { name: 'Preview' }).click();
    await review.getByTestId('clip-platforms').getByRole('button', { name: 'YouTube Shorts', exact: true }).click();
    await expect(review.getByTestId('clip-length-note')).toContainText('YouTube Shorts takes up to 3 min. This clip is 8 min.');
    await review.getByRole('button', { name: 'Trim to fit' }).click();
    await expect.poll(() => { const c = clip(clipId); return c.end - c.start; }).toBeLessThanOrEqual(180);
  } finally {
    await cleanUp(page);
  }
});
