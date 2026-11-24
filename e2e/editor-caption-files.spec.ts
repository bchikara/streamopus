import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { test, expect } from './support/test';
import type { Locator, Page } from '@playwright/test';
import { mongo, signIn } from './support/helpers';
import { api, editorUp, removeEditsNamed, saved, selectRange } from './support/editor';

/**
 * Caption and transcript files (components/tape/edit/captions/FileDownloads.tsx,
 * export/ExportCaptions.tsx; rules lib/edit/captionFiles.ts, subtitleFile.ts):
 * - Captions panel > Text > Download: SRT and VTT of the edit after a cut, with
 *   rising times inside the edit's length, at most 42 characters a line and 2
 *   lines a cue; the transcript as text, Markdown and Word (a zip whose
 *   word/document.xml holds the words), with and without timestamps;
 * - the export sheet: burned-in captions said plainly, a captions file next to
 *   the video and a subtitle track inside the MP4; the row offers SRT and VTT,
 *   the MP4 has a mov_text stream (ffprobe), and the SRT made by the export is
 *   the editor's own (same cue times).
 * Edits are named "E2E caption files" and deleted at the end with their exports.
 */

const NAME = 'E2E caption files';
/** A test-account take with a camera and at least 100 transcribed words: E2E_VIDEO_TAKE, else the shortest such take. */
function spokenVideoTake(): string {
  if (process.env.E2E_VIDEO_TAKE) return process.env.E2E_VIDEO_TAKE;
  return mongo(`
    const u=db.users.findOne({email:"e2e-host@test.local"})._id;
    const ps=db.projects.find({userId:u}).toArray().map(p=>p._id);
    let hit="";
    db.recordings.find({projectId:{$in:ps},status:"ready",transcriptId:{$exists:true}}).sort({duration:1}).forEach(r=>{
      if (hit) return;
      const t=db.transcripts.findOne({_id:r.transcriptId},{words:1});
      if (!t||!t.words||t.words.length<100) return;
      if (db.tracks.countDocuments({recordingId:r._id,type:"video",status:"ready"})>0) hit=r._id.toString();
    });
    print(hit)`).trim();
}
const VIDEO_TAKE = spokenVideoTake();
const RENDER_MS = 480_000;
test.use({ actionTimeout: 20_000 });

interface ExportRow { id: string; status: string; files?: Array<{ name: string }>; subtitles?: { sidecar: boolean; track: boolean } }
const exportsOf = async (page: Page, editId: string): Promise<ExportRow[]> => ((await api(page, 'GET', `/api/edits/${editId}/exports`)).body as unknown as { exports: ExportRow[] }).exports;
const sheet = (page: Page) => page.getByRole('dialog', { name: 'Export' });
const stamp = (s: string) => { const [h, m, rest] = s.split(':'); return Number(h) * 3600 + Number(m) * 60 + Number(rest.replace(',', '.')); };

async function save(page: Page, button: Locator, name: string): Promise<string> {
  const [got] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), button.click()]);
  const to = test.info().outputPath(name);
  await got.saveAs(to);
  return to;
}

/** Cue times and text lines of an SRT or VTT file. */
function cuesIn(text: string): Array<{ start: number; end: number; lines: string[] }> {
  return text.split(/\n\n+/).map((block) => {
    const lines = block.split('\n');
    const k = lines.findIndex((l) => l.includes('-->'));
    if (k < 0) return null;
    const [a, b] = lines[k].split(' --> ');
    return { start: stamp(a), end: stamp(b.split(' ')[0]), lines: lines.slice(k + 1).filter(Boolean) };
  }).filter((c): c is { start: number; end: number; lines: string[] } => c !== null);
}

function checkCues(text: string, length: number): void {
  const cues = cuesIn(text);
  expect(cues.length).toBeGreaterThan(3);
  cues.forEach((c, k) => {
    expect(c.end).toBeGreaterThan(c.start);
    if (k > 0) expect(c.start).toBeGreaterThanOrEqual(cues[k - 1].end - 0.0005);
    expect(c.end).toBeLessThanOrEqual(length + 0.001);
    expect(c.lines.length).toBeLessThanOrEqual(2);
    for (const l of c.lines) expect(l.replace(/<[^>]+>/g, '').length, l).toBeLessThanOrEqual(42);
  });
}

test('caption files: SRT, VTT and transcripts from the Captions panel, and captions with a video export', async ({ page }) => {
  test.setTimeout(700_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);
  const transcript = (await api(page, 'GET', `/api/recordings/${VIDEO_TAKE}/transcript`)).body as unknown as { transcript?: { words?: Array<{ text: string }> } } | null;
  test.skip(!transcript?.transcript?.words?.length, 'no test-account video take has a transcript with words');
  await removeEditsNamed(page, VIDEO_TAKE, NAME);
  const made = await api(page, 'POST', '/api/edits', { recordingId: VIDEO_TAKE, name: NAME });
  expect(made.status).toBe(201);
  const id = made.body!.edit!.id;
  try {
    await page.goto(`/dashboard/edit/${id}`);
    await editorUp(page);
    await selectRange(page, 2, 5);
    await page.keyboard.press('Delete');
    await saved(page);
    const length = await page.evaluate(() => (window as unknown as { __cuePlayer: { length: number } }).__cuePlayer.length);

    // The Captions panel: the Download card in the Text tab.
    await page.getByRole('tab', { name: 'Captions' }).click();
    await expect(page.getByTestId('captions-panel')).toBeVisible({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await page.getByTestId('caption-files-open').click();
    const card = page.getByTestId('caption-files');
    const srt = fs.readFileSync(await save(page, card.getByTestId('caption-srt'), 'edit.srt'), 'utf8');
    checkCues(srt, length);
    expect(srt.startsWith('1\n')).toBe(true);
    const vtt = fs.readFileSync(await save(page, card.getByTestId('caption-vtt'), 'edit.vtt'), 'utf8');
    expect(vtt.startsWith('WEBVTT\n\n1\n')).toBe(true);
    checkCues(vtt, length);
    expect(cuesIn(vtt).map((c) => c.start)).toEqual(cuesIn(srt).map((c) => c.start));
    await expect(page.getByTestId('caption-files-status')).toContainText('Saved');

    const txt = fs.readFileSync(await save(page, card.getByTestId('transcript-txt'), 'edit.txt'), 'utf8');
    expect(txt.startsWith(`${NAME}\n\n`)).toBe(true);
    expect(txt).toMatch(/\[\d\d:\d\d\]/);
    await card.getByTestId('transcript-timestamps').uncheck();
    const md = fs.readFileSync(await save(page, card.getByTestId('transcript-md'), 'edit.md'), 'utf8');
    expect(md.startsWith(`# ${NAME}\n\n`)).toBe(true);
    expect(md).not.toMatch(/\[\d\d:\d\d\]/);
    const docx = await save(page, card.getByTestId('transcript-docx'), 'edit.docx');
    execFileSync('unzip', ['-t', docx]);
    const xml = execFileSync('unzip', ['-p', docx, 'word/document.xml'], { encoding: 'utf8' });
    const firstLine = cuesIn(srt)[0].lines[0].split(' ').slice(0, 2).join(' ').replace(/&/g, '&amp;').replace(/</g, '&lt;');
    expect(xml).toContain(firstLine);

    // The export sheet: burned in or not, a file next to the video, a track inside it.
    await page.getByTestId('export-open').click();
    await expect(sheet(page)).toBeVisible();
    await expect(sheet(page).getByTestId('export-captions')).toBeVisible({ timeout: 30_000 });
    await expect(sheet(page).getByTestId('export-burned')).toBeVisible();
    await sheet(page).getByRole('radiogroup', { name: 'Resolution' }).getByRole('radio', { name: '720p', exact: true }).click();
    await sheet(page).getByTestId('export-caption-file').check();
    await sheet(page).getByTestId('export-caption-track').check();
    await sheet(page).getByTestId('export-start').click();
    const row = sheet(page).getByTestId('export-row').first();
    await expect(row).toHaveAttribute('data-status', 'ready', { timeout: RENDER_MS });
    const [done] = await exportsOf(page, id);
    expect(done.subtitles).toEqual({ sidecar: true, track: true });
    expect(done.files?.map((f) => f.name.split('.').pop())).toEqual(['mp4', 'srt', 'vtt']);
    await expect(row.getByTestId('export-caption-track-note')).toBeVisible();
    const side = row.getByTestId('export-side-file');
    await expect(side).toHaveCount(2);
    const madeSrt = fs.readFileSync(await save(page, side.first(), 'export.srt'), 'utf8');
    expect(cuesIn(madeSrt).map((c) => c.start)).toEqual(cuesIn(srt).map((c) => c.start).filter((s) => s < length));
    const mp4 = await save(page, row.getByTestId('export-download'), 'export.mp4');
    const streams = (JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', mp4], { encoding: 'utf8' })) as { streams: Array<{ codec_type: string; codec_name: string }> }).streams;
    expect(streams.some((s) => s.codec_type === 'subtitle' && s.codec_name === 'mov_text')).toBe(true);
    await page.screenshot({ path: test.info().outputPath('caption-files-export.png') });
  } finally {
    for (const e of await exportsOf(page, id).catch(() => [])) await api(page, 'DELETE', `/api/exports/${e.id}`);
    await removeEditsNamed(page, VIDEO_TAKE, NAME);
  }
});
