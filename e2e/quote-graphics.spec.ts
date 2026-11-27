import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, autoTranscriptSettled, mongo, signIn } from './support/helpers';

/**
 * Quote cards (backend utils/quoteScore, quoteCard, quoteGraph,
 * controllers/quoteController + quoteCardController, queues/quoteVideoQueue;
 * frontend components/tape/library/QuoteCards, QuotePicker, QuoteDesigner):
 *
 * 1. Moments tab, "Make a quote card": the suggestions list the strong line
 *    ("not X but Y", a lesson) with its reasons and leave out the question
 *    and the filler; AI ranking says calmly it is not set up (no key in e2e).
 * 2. "Pick any sentence" finds a line by search.
 * 3. Choosing a suggestion opens the designer with a live preview drawn by
 *    the server; changing layout and size redraws it at the new shape.
 * 4. Save card: the card is listed; its PNG download is a 1080x1350 PNG whose
 *    text region differs from the background.
 * 5. Make a video: progress, then a video download with sound.
 * 6. Delete removes the row.
 *
 * Like audiogram.spec.ts: a 30 second take made here with ffmpeg and added
 * through the Library, a transcript written straight to the database.
 * Everything it makes is removed at the end.
 */

test.setTimeout(420_000);

const SHOW = 'E2E quote show';
const FILE = path.join(os.tmpdir(), 'e2e-quote.mp4');
const LENGTH = 30;
const LINES = [
  'So yeah, thanks for having me on the show today.',
  'It was not about working harder, but about working on the right thing every single week.',
  'Um, you know, like, it was kind of, I mean, basically a lot of stuff, you know.',
  'What would you tell someone starting out today?',
  'I learned that the hard way when we went from five people to forty in a single year.',
];

const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;
const showId = () => mongo(`const p=db.projects.findOne({userId:${user()},name:"${SHOW}"}); print(p?p._id.toString():"")`);

async function api(page: Page, method: string, url: string, body?: unknown) {
  return page.evaluate(async ({ method, url, body }) => {
    const r = await fetch(`${location.protocol}//${location.hostname}:8000${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return r.json();
  }, { method, url, body });
}

async function cleanUp(page: Page) {
  for (let id = showId(), guard = 0; id && guard < 5; id = showId(), guard++) {
    const recs = mongo(`print(db.recordings.find({projectId:ObjectId("${id}")}).toArray().map(r=>'ObjectId("'+r._id+'")').join(","))`);
    if (recs) {
      const cards = mongo(`print(db.quotecards.find({recordingId:{$in:[${recs}]}}).toArray().map(c=>c._id.toString()).join(","))`);
      for (const card of cards.split(',').filter(Boolean)) await api(page, 'DELETE', `/api/quotes/${card}`);
    }
    await api(page, 'DELETE', `/api/projects/${id}`);
    if (recs) mongo(`db.clips.deleteMany({recordingId:{$in:[${recs}]}}); db.transcripts.deleteMany({recordingId:{$in:[${recs}]}}); db.quotecards.deleteMany({recordingId:{$in:[${recs}]}})`);
  }
}

/** The take's words, one line after another, half a second a word, speaker Ada. */
function transcriptWords(): string {
  let t = 1;
  const out: string[] = [];
  for (const line of LINES) {
    for (const w of line.split(' ')) { out.push(`{start:${t.toFixed(2)},end:${(t + 0.35).toFixed(2)},text:${JSON.stringify(w)},speaker:"Ada Lovelace",confidence:0.95}`); t += 0.45; }
    t += 0.8;
  }
  return out.join(',');
}

async function seed(page: Page): Promise<string> {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=0x202020:size=1280x720:rate=15:duration=${LENGTH}`,
    '-f', 'lavfi', '-i', `sine=frequency=300:duration=${LENGTH}`,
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
  mongo(`const r=ObjectId("${recId}"); db.transcripts.deleteMany({recordingId:r});
    db.transcripts.insertOne({recordingId:r,language:"en",duration:${LENGTH},translations:[],generatedAt:new Date(),fullText:"",words:[${transcriptWords()}]});`);
  return recId;
}

const fetchBytes = (url: string): Buffer => execFileSync('curl', ['-sS', '-L', url], { maxBuffer: 64 * 1024 * 1024 });
const crop = (file: string, box: string, sec?: number): Buffer => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...(sec !== undefined ? ['-ss', String(sec)] : []), '-i', file, '-frames:v', '1', '-vf', `crop=${box.replace(/^(\d+)x(\d+)/, '$1:$2')}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { maxBuffer: 32 * 1024 * 1024 });
const bright = (raw: Buffer) => { let n = 0; for (let i = 0; i < raw.length; i += 3) if (raw[i] > 200 && raw[i + 1] > 200 && raw[i + 2] > 200) n++; return n; };

test('quote card from a suggested line, designed, saved, downloaded, with a video', async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard/library');
  await cleanUp(page);
  try {
    const recId = await seed(page);
    await page.goto(`/dashboard/library/rec-${recId}`);
    await page.getByRole('tab', { name: /Moments/ }).click();
    const section = page.getByTestId('quote-cards');
    await section.getByTestId('quote-start').click();

    // 1. Suggestions: the strong lines, not the question or the filler; AI ranking not set up.
    const suggestions = section.getByTestId('quote-suggestions');
    await expect(suggestions).toBeVisible();
    await expect(suggestions.getByText(/not about working harder/)).toBeVisible();
    await expect(suggestions.getByText('A turn of phrase').first()).toBeVisible();
    await expect(suggestions.getByText(/What would you tell/)).toHaveCount(0);
    await expect(suggestions.getByText(/basically a lot of stuff/)).toHaveCount(0);
    await expect(section.getByTestId('quote-ai-off')).toContainText('AI ranking is not set up on this server yet');

    // 2. Any sentence, by search.
    await section.getByRole('tab', { name: 'Pick any sentence' }).click();
    await section.getByLabel('Search the transcript').fill('forty');
    await expect(section.getByTestId('quote-sentences').getByRole('button')).toHaveCount(1);
    await section.getByRole('tab', { name: 'Suggested' }).click();

    // 3. Designer with a live preview that follows layout and size.
    await suggestions.getByRole('button', { name: /not about working harder/ }).click();
    const designer = section.getByTestId('quote-designer');
    await expect(designer.getByTestId('quote-text')).toHaveValue(/It was not about working harder, but/);
    const preview = designer.getByTestId('quote-preview');
    await expect(preview).toBeVisible({ timeout: 30_000 });
    await designer.getByRole('radio', { name: 'Centred' }).click();
    await designer.getByRole('radio', { name: 'Portrait' }).click();
    // Half size of 1080x1350 (the height rounded to an even number by the encoder).
    await expect.poll(async () => preview.evaluate((img: HTMLImageElement) => img.naturalWidth === 540 && Math.abs(img.naturalHeight - 675) <= 1), { timeout: 30_000 }).toBe(true);

    // 4. Save; download the PNG: 1080x1350, text over the background.
    await designer.getByTestId('quote-save').click();
    const row = section.getByTestId('quote-card-row').first();
    await expect(row).toContainText('1080 x 1350');
    const cardId = mongo(`print(db.quotecards.findOne({recordingId:ObjectId("${recId}")})._id.toString())`);
    const png = await api(page, 'GET', `/api/quotes/${cardId}/download?kind=png`) as { url: string };
    const pngFile = path.join(os.tmpdir(), 'e2e-quote.png');
    fs.writeFileSync(pngFile, fetchBytes(png.url));
    const meta = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height', '-of', 'json', pngFile]).toString()).streams[0];
    expect(`${meta.codec_name} ${meta.width}x${meta.height}`).toBe('png 1080x1350');
    expect(bright(crop(pngFile, '900x500:90:450'))).toBeGreaterThan(5000);
    expect(bright(crop(pngFile, '20x20:0:0'))).toBe(0);

    // 5. The video: made on request, then downloadable with sound.
    await row.getByRole('button', { name: 'Make a video' }).click();
    await expect(row.getByText(/Making the video/)).toBeVisible();
    await expect(row.getByRole('button', { name: 'Video' })).toBeVisible({ timeout: 240_000 });
    const mp4 = await api(page, 'GET', `/api/quotes/${cardId}/download?kind=mp4`) as { url: string };
    const streams = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height', '-of', 'json', mp4.url]).toString()).streams as Array<{ codec_type: string; width?: number }>;
    expect(streams.some((s) => s.codec_type === 'audio')).toBe(true);
    expect(streams.find((s) => s.codec_type === 'video')?.width).toBe(1080);

    // 6. Delete.
    await row.getByRole('button', { name: 'Delete this quote card' }).click();
    await page.getByRole('alertdialog', { name: 'Delete this quote card?' }).getByRole('button', { name: 'Delete' }).click();
    await expect(section.getByTestId('quote-card-row')).toHaveCount(0);
  } finally {
    await cleanUp(page);
  }
});
