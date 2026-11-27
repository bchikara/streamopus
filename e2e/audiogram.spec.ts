import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, autoTranscriptSettled, mongo, signIn } from './support/helpers';

/**
 * Audiograms (backend utils/audiogram, services/audiogramShapes; frontend
 * components/tape/clips/AudiogramReview, library/MomentAudiogram):
 *
 * 1. From a moment: "Audiogram" on its row makes one at once with the
 *    moment's start, end and captions. It appears as its own row with
 *    progress, then "Made" and a download: a 1080x1920 file whose wave
 *    region holds the lime bars and changes over time (the bars follow the
 *    sound, which swells and falls).
 * 2. From the take: "Make an audiogram" opens a draft on the take's first
 *    half minute with the preview, trim words and look controls. Adding 1:1,
 *    choosing Line and changing the title are saved; Make it makes both
 *    shapes; a new background afterwards marks it out of date.
 *
 * Like clip-captions.spec.ts: a 30 second take made here with ffmpeg and
 * added through the Library, a transcript written straight to the database
 * and one suggested clip. Everything it makes is removed at the end.
 */

test.setTimeout(420_000);

const SHOW = 'E2E audiogram show';
const FILE = path.join(os.tmpdir(), 'e2e-audiogram.mp4');
const LENGTH = 30;
const textOf = (k: number) => (['Here', 'is', 'why', 'it', 'matters.'][k % 5]);

const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;
const showId = () => mongo(`const p=db.projects.findOne({userId:${user()},name:"${SHOW}"}); print(p?p._id.toString():"")`);
type Row = { status: string; kind: string | null; captionStyle: string | null; audiogram: { formats: string[]; wave: string; title: string; background: string } | null; renders: Array<{ aspect: string; look: string | null }> };
const audiograms = (recId: string) => JSON.parse(mongo(`print(JSON.stringify(db.clips.find({recordingId:ObjectId("${recId}"),kind:"audiogram"}).sort({createdAt:1}).toArray().map(c=>({id:c._id.toString(),status:c.status,kind:c.kind??null,captionStyle:c.captionStyle??null,audiogram:c.audiogram??null,renders:(c.renders||[]).map(r=>({aspect:r.aspect,look:r.look??null}))}))))`)) as Array<Row & { id: string }>;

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
  // Pink noise that swells and falls every 2 s over a dark picture: the bars must move with it.
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=0x202020:size=1280x720:rate=15:duration=${LENGTH}`,
    '-f', 'lavfi', '-i', `anoisesrc=color=pink:amplitude=0.5:duration=${LENGTH}`, '-af', "volume='0.01+0.99*abs(sin(0.5*PI*t))':eval=frame",
    '-c:v', 'libx264', '-crf', '32', '-g', '15', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', FILE]);
  await page.getByRole('button', { name: 'Add recordings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add recordings' });
  await sheet.getByRole('combobox').first().selectOption('__new__');
  await sheet.getByLabel('Name of the new show').fill(SHOW);
  await sheet.locator('input[type=file]').setInputFiles(FILE);
  await sheet.getByRole('button', { name: /Add 1 file/ }).click();
  await sheet.getByRole('button', { name: 'Done' }).click({ timeout: 60_000 });

  const recId = mongo(`print(db.recordings.findOne({projectId:ObjectId("${showId()}")})._id.toString())`);
  await expect.poll(() => mongo(`print(db.tracks.countDocuments({recordingId:ObjectId("${recId}"),type:"audio",status:"ready"}))`), { timeout: 120_000 }).not.toBe('0');
  // The automatic transcript of the added file finishes first, or it would replace the words written below.
  await autoTranscriptSettled(recId);
  const words = Array.from({ length: 50 }, (_, k) => `{start:${2 + k * 0.5},end:${2 + k * 0.5 + 0.4},text:"${textOf(k)}",speaker:"Ada Lovelace"}`).join(',');
  const clipId = mongo(`
    const r=ObjectId("${recId}"); const p=ObjectId("${showId()}"); const u=${user()};
    db.transcripts.deleteMany({recordingId:r});
    db.transcripts.insertOne({recordingId:r,language:"en",duration:${LENGTH},translations:[],generatedAt:new Date(),fullText:"",words:[${words}]});
    print(db.clips.insertOne({recordingId:r,projectId:p,userId:u,startSec:2,endSec:10,transcript:"Here is why it matters.",title:"A shareable moment",score:80,captionStyle:"bold-pop",
      signals:{paceRatio:1,hookCount:1,questionCount:0,meanConfidence:0.9,durationSec:8},status:"suggested",detectorVersion:"e2e-audiogram",createdAt:new Date(),updatedAt:new Date()}).insertedId.toString())`);
  return { recId, clipId };
}

const frame = (url: string, sec: number, crop: string): Buffer => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(sec), '-i', url, '-frames:v', '1', '-vf', `crop=${crop}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { maxBuffer: 32 * 1024 * 1024 });
const count = (raw: Buffer, test: (r: number, g: number, b: number) => boolean) => { let n = 0; for (let i = 0; i < raw.length; i += 3) if (test(raw[i], raw[i + 1], raw[i + 2])) n++; return n; };
const lime = (r: number, g: number, b: number) => r > 150 && g > 200 && b < 90 && g > r;
const size = (url: string) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', url]).toString().trim();
/** 9:16 wave region (utils/audiogram layout: 82% wide, 16% high, centred at 47%). */
const WAVE_916 = '880:300:100:750';

test('audiogram from a moment, then one from the take with its own look', async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard/library');
  await cleanUp(page);
  try {
    const { recId } = await seed(page);
    await page.goto(`/dashboard/library/rec-${recId}`);
    await page.getByRole('tab', { name: /Moments/ }).click();

    // 1. From the moment: made at once, with the moment's range and captions.
    const moment = page.getByRole('listitem').filter({ hasText: 'A shareable moment' }).first();
    await moment.getByRole('button', { name: 'Audiogram' }).click();
    const made = page.getByRole('listitem').filter({ hasText: 'Audiogram: A shareable moment' });
    await expect(made).toBeVisible();
    await expect(made.getByText('Making it now')).toBeVisible();
    await expect(made.getByText('Made', { exact: true })).toBeVisible({ timeout: 240_000 });
    const first = audiograms(recId)[0];
    expect(first.captionStyle).toBe('bold-pop');
    expect(first.renders.map((r) => r.aspect)).toEqual(['9:16']);
    const { url } = await api(page, 'GET', `/api/clips/${first.id}/download?aspect=9%3A16`) as { url: string };
    expect(size(url)).toBe('1080,1920');
    // Take seconds 3 and 5 are loud, 4 is near silent; the audiogram starts at take second 2.
    const loud = frame(url, 1, WAVE_916);
    const quiet = frame(url, 2, WAVE_916);
    expect(count(loud, lime)).toBeGreaterThan(2 * count(quiet, lime));
    let changed = 0;
    for (let i = 0; i < loud.length; i++) changed += Math.abs(loud[i] - quiet[i]);
    expect(changed / loud.length).toBeGreaterThan(2);
    // Not in the triage of suggestions (home's review drawer).
    const listed = await api(page, 'GET', `/api/clips?recordingId=${recId}`) as { clips: Array<{ kind?: string }> };
    expect(listed.clips.some((c) => c.kind === 'audiogram')).toBe(false);

    // 2. From the take: a draft opens with its preview and controls.
    await page.getByTestId('audiogram-start').getByRole('button', { name: 'Make an audiogram' }).click();
    const review = page.getByTestId('audiogram-review');
    await expect(review).toBeVisible();
    await expect(review.getByTestId('audiogram-preview')).toHaveAttribute('data-aspect', '9:16');
    await expect(review.getByTestId('audiogram-title')).toHaveText(SHOW);
    await expect(review.getByTestId('audiogram-speaker')).toHaveText('Ada Lovelace');
    const controls = review.getByTestId('audiogram-controls');
    await controls.getByRole('group', { name: 'Shapes' }).getByRole('button', { name: '1:1' }).click();
    await controls.getByRole('group', { name: 'Waveform' }).getByRole('button', { name: 'Line' }).click();
    await controls.getByLabel('Title').fill('The Long Game');
    await expect(review.getByTestId('audiogram-title')).toHaveText('The Long Game');
    await expect(review.getByTestId('clip-save')).toHaveText('Saved');
    const draft = audiograms(recId)[1];
    expect(draft.status).toBe('suggested');
    expect(draft.audiogram).toMatchObject({ formats: ['9:16', '1:1'], wave: 'line', title: 'The Long Game' });
    await expect(review.getByTestId('audiogram-preview')).toHaveAttribute('data-aspect', '1:1');
    await page.screenshot({ path: test.info().outputPath('audiogram-review.png') });

    // The server refuses an audiogram with no shape.
    expect((await api(page, 'PATCH', `/api/clips/${draft.id}/audiogram`, { style: { formats: [] } })).success).toBe(false);

    const row = page.getByRole('listitem').filter({ has: review });
    await row.getByRole('button', { name: 'Make it' }).click();
    await expect.poll(() => audiograms(recId)[1].status, { timeout: 240_000 }).toBe('ready');
    expect(audiograms(recId)[1].renders.map((r) => r.aspect)).toEqual(['9:16', '1:1']);
    const square = await api(page, 'GET', `/api/clips/${draft.id}/download?aspect=1%3A1`) as { url: string };
    expect(size(square.url)).toBe('1080,1080');

    // A new background after making it: out of date, Make it again.
    await controls.getByRole('button', { name: 'White' }).first().click();
    await expect(row.getByText('Made before your last change')).toBeVisible();
    await expect(row.getByRole('button', { name: 'Make it again' })).toBeVisible();
  } finally {
    await cleanUp(page);
  }
});
