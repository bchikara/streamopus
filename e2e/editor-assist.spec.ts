import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { autoTranscriptSettled, mongo, signIn } from './support/helpers';
import { API, api, editorUp, saved, undo } from './support/editor';

/**
 * Ask the editor (gap-ai-edit-assistant; backend services/editAssist,
 * frontend components/tape/edit/assist/) on a generated 60 s file in a new
 * show with a SYNTHETIC transcript written into the test database:
 * - "Tighten this" (rules, no AI): the filler words and the long silence are
 *   proposed, shown hatched on the timeline before anything changes, Apply
 *   shortens the edit as one step and Undo brings it back;
 * - "Make a 30 s clip about pricing" proposes a clip (outlined on the timeline);
 * - with a fake model (POST /api/dev/assist/model, this account only), an AI
 *   suggestion whose range is outside the take is dropped and said so.
 * Everything is made in "E2E assist ..." and deleted after.
 */

const SHOW = `E2E assist ${Date.now()}`;
let WORK = '';

function makeClip(): string {
  const file = path.join(WORK, 'assist.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=gray:s=320x240:r=30:d=60',
    // Silent from 14 to 18 s (a long silence to tighten); a tone elsewhere stands for speech.
    '-f', 'lavfi', '-i', "aevalsrc='0.2*sin(2*PI*220*t)*(lt(t,14)+gte(t,18))':s=48000:d=60",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
  return file;
}

interface W { start: number; end: number; text: string; speaker: string }
function synthetic(): W[] {
  const out: W[] = [];
  const put = (from: number, text: string, step = 0.3) => {
    let at = from;
    for (const t of text.split(' ')) { out.push({ start: Math.round(at * 1000) / 1000, end: Math.round((at + step) * 1000) / 1000, text: t, speaker: 'Host' }); at += step + 0.1; }
  };
  put(1, 'Hey um so how was your weekend?');
  put(5, 'It was uh fine thanks for asking.');
  put(9, 'Okay um let us get going now.');
  put(18.5, 'Today we talk about pricing.');
  const pricing = 'The pro plan price is twenty dollars a month and the cost of the team plan is more. People pay for the plan because the price is fair. Pricing changes next year when the plans cost a little more.';
  put(21, pricing);
  put(21 + pricing.split(' ').length * 0.4 + 1, 'Thanks for listening everyone.');
  return out;
}

async function upload(page: Page, file: string, showId: string): Promise<void> {
  const b64 = fs.readFileSync(file).toString('base64');
  const status = await page.evaluate(async ([data, name, show, base]) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: 'video/mp4' }), name);
    form.append('projectId', show);
    form.append('name', name);
    const token = localStorage.getItem('token');
    const r = await fetch(`${base}/api/upload`, { method: 'POST', credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
    return r.status;
  }, [b64, path.basename(file), showId, API] as const);
  expect(status).toBeLessThan(300);
}

interface Rec { id: string; prep?: { editable: boolean } }
async function takeOf(page: Page, showId: string): Promise<Rec | undefined> {
  const items = ((await api(page, 'GET', '/api/library')).body as unknown as { items?: Array<{ showId: string; takes: Rec[] }> }).items ?? [];
  return items.filter((i) => i.showId === showId).flatMap((i) => i.takes)[0];
}

function writeTranscript(recordingId: string): void {
  const words = JSON.stringify(synthetic());
  mongo(`const id=ObjectId("${recordingId}");const w=${words};
    db.transcripts.deleteMany({recordingId:id});
    db.transcripts.insertOne({recordingId:id,language:"en",words:w,fullText:w.map(x=>x.text).join(" "),duration:60,translations:[],speakers:[],generatedAt:new Date(),createdAt:new Date(),updatedAt:new Date()});
    db.recordings.updateOne({_id:id},{$set:{transcriptionStatus:"completed"}});print("ok")`);
}

/** Types a request into the panel and waits for suggestions (asks again while the sound is still being read). */
async function ask(page: Page, prompt: string): Promise<void> {
  const panel = page.getByTestId('assist-panel');
  await expect.poll(async () => {
    await panel.getByLabel('What should change?').fill(prompt);
    await panel.getByRole('button', { name: 'Ask', exact: true }).click();
    await expect(panel.getByRole('button', { name: 'Ask', exact: true })).toBeEnabled({ timeout: 60_000 });
    return panel.getByTestId('assist-proposal').count();
  }, { timeout: 120_000, intervals: [3000] }).toBeGreaterThan(0);
}

test('ask the editor: tighten with rules, apply, undo; a clip about pricing; an AI range outside the take is dropped', async ({ page }) => {
  test.setTimeout(600_000);
  WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-e2e-assist-'));
  await signIn(page);
  const made = await api(page, 'POST', '/api/projects', { name: SHOW });
  const showId = (made.body as unknown as { show?: { id: string } }).show?.id ?? '';
  expect(showId).toBeTruthy();
  let editId = '';
  let takeId = '';
  try {
    await upload(page, makeClip(), showId);
    await expect.poll(async () => (await takeOf(page, showId))?.prep?.editable ?? false, { timeout: 180_000 }).toBe(true);
    takeId = (await takeOf(page, showId))!.id;
    await autoTranscriptSettled(takeId);
    writeTranscript(takeId);
    const edit = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: 'E2E assist' });
    expect(edit.status).toBe(201);
    editId = edit.body!.edit!.id;
    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);
    await page.getByRole('tab', { name: 'Ask' }).click();
    const panel = page.getByTestId('assist-panel');

    // Tighten this: proposals with a preview on the timeline; nothing has changed yet.
    const total = await page.getByTestId('edit-total').innerText();
    await ask(page, 'Tighten this');
    await expect(panel.getByTestId('assist-proposal').first()).toContainText('filler');
    await expect(page.getByTestId('assist-cut-preview').first()).toBeVisible();
    await expect(page.getByTestId('edit-total')).toHaveText(total);
    await page.screenshot({ path: test.info().outputPath('assist-preview.png') });

    // Apply: one step; the preview goes; Undo restores the edit.
    await panel.getByRole('button', { name: /^Apply all/ }).click();
    await expect(panel.getByTestId('assist-applied')).toBeVisible();
    await expect(page.getByTestId('edit-total')).not.toHaveText(total);
    await expect(page.getByTestId('assist-cut-preview')).toHaveCount(0);
    await saved(page);
    await page.screenshot({ path: test.info().outputPath('assist-applied.png') });
    await undo(page);
    await expect(page.getByTestId('edit-total')).toHaveText(total);

    // A 30 s clip about pricing is proposed (not made until applied).
    await ask(page, 'Make a 30 s clip about pricing');
    await expect(panel.locator('[data-testid="assist-proposal"][data-kind="clip"]').first()).toBeVisible();
    await expect(page.getByTestId('assist-clip-preview').first()).toBeVisible();
    await panel.getByRole('button', { name: 'Skip' }).click();
    await expect(page.getByTestId('assist-clip-preview')).toHaveCount(0);

    // A fake model: one good cut and one pointing past the end of the take. The bad one is dropped.
    const fake = await api(page, 'POST', '/api/dev/assist/model', { answer: { suggestions: [
      { kind: 'cut', from: 0, to: 0, title: 'Weekend chat', why: 'Small talk before the topic' },
      { kind: 'cut', from: 2, to: 5000, title: 'Invented range', why: 'Not in the take' },
    ] } });
    expect(fake.status).toBe(200);
    await ask(page, 'Remove the tangents');
    await expect(panel.getByTestId('assist-proposal')).toHaveCount(1);
    await expect(panel.getByTestId('assist-proposal')).toContainText('Weekend chat');
    await expect(panel.getByTestId('assist-note')).toContainText('left out');
    await page.screenshot({ path: test.info().outputPath('assist-ai-dropped.png') });
  } finally {
    await api(page, 'POST', '/api/dev/assist/model', {});
    if (editId) await api(page, 'DELETE', `/api/edits/${editId}`);
    if (takeId) mongo(`db.transcripts.deleteMany({recordingId:ObjectId("${takeId}")});db.editassistruns.deleteMany({recordingId:ObjectId("${takeId}")});print("ok")`);
    if (showId) await api(page, 'DELETE', `/api/projects/${showId}`);
    fs.rmSync(WORK, { recursive: true, force: true });
  }
});
