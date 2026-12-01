import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from './support/test';
import type { Page } from '@playwright/test';
import { autoTranscriptSettled, mongo, signIn } from './support/helpers';
import { API, api, editorUp, saved, undo } from './support/editor';

/**
 * Find retakes and Tighten in the editor (backend utils/retakeFind.ts and
 * utils/tightenFind.ts, transcript/RetakesView.tsx) on a generated 40 s file
 * in a new show, with a SYNTHETIC transcript written straight into the test
 * database (speech-to-text cannot be relied on to write a retake from a
 * tone). The transcript holds:
 * - 1-3 s "So the thing is—", 3.5-5 s "let me start again.", 5.5-9 s
 *   "So the thing is, we shipped it on Friday." (a retake with a cue);
 * - 12-34 s a slow, pause-heavy passage (a slow stretch to tighten).
 * Checks: the Retakes tab lists one retake with the last attempt kept; the
 * earlier words are marked in the transcript; Accept strikes them through
 * as one undo step; "Use this one instead" moves the keeper; Keep both sets
 * it aside; Accept all; the slow stretch is listed and Tighten pauses cuts
 * no words; the AI line says it is not set up (no ANTHROPIC_API_KEY locally).
 * Everything is made in "E2E retakes ..." and deleted after.
 */

const SHOW = `E2E retakes ${Date.now()}`;
let WORK = '';

function makeClip(): string {
  const file = path.join(WORK, 'retakes.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=gray:s=320x240:r=30:d=40',
    // Silent through the slow passage: Tighten leaves a pause alone when it has sound in it (a steady tone would).
    '-f', 'lavfi', '-i', "aevalsrc='0.2*sin(2*PI*220*t)*(lt(t,12)+gte(t,34))':s=48000:d=40",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
  return file;
}

interface W { start: number; end: number; text: string; speaker: string }
function synthetic(): W[] {
  const out: W[] = [];
  const put = (from: number, text: string, step = 0.3, gap = 0) => {
    let at = from;
    for (const t of text.split(' ')) { out.push({ start: Math.round(at * 1000) / 1000, end: Math.round((at + step) * 1000) / 1000, text: t, speaker: 'Host' }); at += step + gap; }
  };
  put(1, 'So the thing is—');
  put(3.5, 'let me start again.');
  put(5.5, 'So the thing is, we shipped it on Friday.');
  // Slow: 0.3 s words with 0.75 s pauses (under Clean up's 1.2 s silences).
  put(12, Array.from({ length: 20 }, (_, k) => `slowly${k}`).join(' '), 0.3, 0.75);
  put(36, 'And that is the end.');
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

/** Replaces the take's transcript with the synthetic one (test account, test show only). */
function writeTranscript(recordingId: string): void {
  const words = JSON.stringify(synthetic());
  mongo(`const id=ObjectId("${recordingId}");const w=${words};
    db.transcripts.deleteMany({recordingId:id});
    db.transcripts.insertOne({recordingId:id,language:"en",words:w,fullText:w.map(x=>x.text).join(" "),duration:40,translations:[],speakers:[],generatedAt:new Date(),createdAt:new Date(),updatedAt:new Date()});
    db.recordings.updateOne({_id:id},{$set:{transcriptionStatus:"completed"}});print("ok")`);
}

test('find retakes and tighten: accept, use another, keep both, accept all, slow stretch', async ({ page }) => {
  test.setTimeout(600_000);
  WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-e2e-retakes-'));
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
    // The upload's own automatic transcript would replace the seeded one; let it finish first.
    await autoTranscriptSettled(takeId);
    writeTranscript(takeId);
    const edit = await api(page, 'POST', '/api/edits', { recordingId: takeId, name: 'E2E retakes' });
    expect(edit.status).toBe(201);
    editId = edit.body!.edit!.id;
    await page.goto(`/dashboard/edit/${editId}`);
    await editorUp(page);

    await page.getByRole('tab', { name: 'Transcript' }).click();
    await page.getByRole('button', { name: 'Retakes', exact: true }).click();
    const view = page.getByTestId('retakes-view');
    await expect(view.getByTestId('retakes-count')).toHaveText('1', { timeout: 60_000 });
    const item = view.getByTestId('retake-item');
    await expect(item.getByTestId('retake-attempt')).toHaveCount(2);
    await expect(item.getByTestId('retake-attempt').nth(1)).toHaveAttribute('data-kept', 'true');
    await expect(view.getByTestId('retakes-ai-off')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('retakes-panel.png') });

    // Accept: the false start and the cue are cut; one undo brings them back.
    await item.getByTestId('retake-accept').click();
    await expect(item).toHaveAttribute('data-state', 'applied');
    await saved(page);
    await page.getByRole('button', { name: 'Transcript', exact: true }).click();
    const words = page.getByTestId('transcript-words');
    await expect(words.locator('[data-w="0"]')).toHaveAttribute('data-state', 'removed');
    await expect(words.locator('[data-w="7"]')).toHaveAttribute('data-state', 'removed');
    await expect(words.locator('[data-w="8"]')).toHaveAttribute('data-state', 'kept');
    await undo(page);
    await expect(words.locator('[data-w="0"]')).toHaveAttribute('data-state', 'kept');
    // Highlights: earlier attempt marked, kept attempt underlined.
    await expect(words.locator('[data-w="0"]')).toHaveAttribute('data-retake', 'earlier');
    await expect(words.locator('[data-w="8"]')).toHaveAttribute('data-retake', 'kept');

    // Use this one instead: the false start becomes the keeper.
    await page.getByRole('button', { name: 'Retakes', exact: true }).click();
    await item.getByTestId('retake-use').first().click();
    await expect(item.getByTestId('retake-attempt').nth(0)).toHaveAttribute('data-kept', 'true');
    await item.getByTestId('retake-use').first().click();
    await expect(item.getByTestId('retake-attempt').nth(1)).toHaveAttribute('data-kept', 'true');

    // Accept all is one undo step.
    const total = await page.getByTestId('edit-total').innerText();
    await view.getByTestId('retakes-accept-all').click();
    await expect(page.getByTestId('edit-total')).not.toHaveText(total);
    await undo(page);
    await expect(page.getByTestId('edit-total')).toHaveText(total);

    // Keep both sets it aside.
    await item.getByTestId('retake-keep-both').click();
    await expect(view.getByTestId('retakes-count')).toHaveText('0');

    // Slow stretch: listed, Tighten pauses cuts no word.
    const slow = view.locator('[data-testid="dull-item"][data-kind="slow"]');
    await expect(slow.first()).toBeVisible();
    await slow.first().getByTestId('dull-tighten').click();
    await expect(slow.first()).toHaveAttribute('data-state', 'applied');
    await saved(page);
    await page.getByRole('button', { name: 'Transcript', exact: true }).click();
    await expect(words.locator('[data-state="removed"]')).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath('retakes-tightened.png') });
  } finally {
    if (editId) await api(page, 'DELETE', `/api/edits/${editId}`);
    if (takeId) mongo(`db.transcripts.deleteMany({recordingId:ObjectId("${takeId}")});print("ok")`);
    if (showId) await api(page, 'DELETE', `/api/projects/${showId}`);
    fs.rmSync(WORK, { recursive: true, force: true });
  }
});
