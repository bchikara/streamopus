import { execFileSync } from 'node:child_process';
import { test, expect } from './support/test';
import type { Browser, Page } from '@playwright/test';
import { API_URL, E2E, SIGNED_OUT, autoTranscriptSettled, mongo, signIn } from './support/helpers';

/**
 * Finding Cue's tools inside the app (owner, 2026-12-19; docs/GROWTH_TOOLS_PLAN.md OWNER DECISION):
 * - Drop a file on Today: it lands in the Library's "Uploads" show without picking a show, the
 *   chooser offers every tool, Transcribe starts it and Open lands on the take's Transcript tab;
 * - Tools hub: Make clips on a recording you have, one step, then Moments;
 * - ⌘K answers "can Cue ..." with the tool;
 * - Getting started: never opens on page load, opened from its app bar launcher, ticks itself
 *   from real data (a take, then clips).
 * Not yet run (merge agent owns the machine). Needs the transcription service for the transcript to finish.
 */

function toneFile(name: string): string {
  const file = test.info().outputPath(name);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '12', '-c:a', 'libmp3lame', file]);
  return file;
}

const uploadsOf = (userEmail: string): string => mongo(`const u=db.users.findOne({email:"${userEmail}"}); const p=db.projects.findOne({userId:u._id,name:"Uploads"}); print(p?p._id.toString():"")`);

test('drop a file on Today: into Uploads, then Transcribe from the chooser', async ({ page }) => {
  test.setTimeout(420_000);
  await signIn(page);
  const name = `drop-${Date.now()}.mp3`;
  await page.goto('/dashboard');
  const drop = page.getByTestId('drop-file').first();
  await expect(drop).toBeVisible({ timeout: 60_000 });
  await drop.getByTestId('drop-file-input').setInputFiles(toneFile(name));
  const chooser = page.getByTestId('tool-chooser');
  await expect(chooser).toBeVisible({ timeout: 180_000 });
  await expect(chooser.locator('[data-tool]')).toHaveCount(6);

  const show = uploadsOf(E2E.email);
  expect(show).not.toBe('');
  const rid = mongo(`print(db.recordings.findOne({projectId:ObjectId("${show}"),name:"${name}"})._id.toString())`);

  await chooser.getByTestId('tool-run-transcript').click();
  await expect(chooser.getByTestId('tool-open-transcript')).toBeVisible({ timeout: 60_000 });
  await chooser.getByTestId('tool-open-transcript').click();
  await expect(page).toHaveURL(new RegExp(`/dashboard/library/rec-${rid}\\?take=${rid}&tab=transcript&tool=transcript`));
  await expect(page.getByRole('tab', { name: 'Transcript' })).toHaveAttribute('aria-selected', 'true');
  await autoTranscriptSettled(rid);
  expect(mongo(`print(db.recordings.findOne({_id:ObjectId("${rid}")}).transcriptStatus)`)).toBe('completed');
  mongo(`db.recordings.deleteOne({_id:ObjectId("${rid}")})`);
});

test('Tools hub: Make clips on a recording, one step, lands on Moments', async ({ page }) => {
  test.setTimeout(300_000);
  await signIn(page);
  await page.goto('/dashboard/tools');
  await expect(page.getByLabel('What do you want to do?')).toBeVisible({ timeout: 60_000 });
  // Every tool on the hub, the search narrows it.
  await expect(page.getByRole('list', { name: 'Tools' }).getByRole('button')).toHaveCount(6);
  await page.getByLabel('What do you want to do?').fill('can Cue make shorts?');
  await expect(page.getByRole('status')).toContainText('Make clips');
  await page.getByTestId('tool-card-clips').click();
  await expect(page).toHaveURL(/\/dashboard\/tools\?tool=clips/);
  const flow = page.getByTestId('tool-flow');
  await flow.getByRole('radio', { name: 'A recording' }).click();
  await flow.getByRole('list', { name: 'Recordings' }).getByRole('button').first().click();
  const chooser = flow.getByTestId('tool-chooser');
  await expect(chooser.locator('[data-tool]')).toHaveCount(1);
  await chooser.getByTestId('tool-run-clips').click();
  await expect(chooser.getByTestId('tool-open-clips')).toBeVisible({ timeout: 60_000 });
  await chooser.getByTestId('tool-open-clips').click();
  await expect(page).toHaveURL(/tab=moments&tool=clips/);
  await expect(page.getByRole('tab', { name: /^Moments/ })).toHaveAttribute('aria-selected', 'true');
});

test('⌘K answers "can Cue ..." with the tool', async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard/library');
  await page.keyboard.press('ControlOrMeta+k');
  const box = page.getByRole('combobox', { name: 'Go anywhere in your studio' });
  await box.fill('can Cue add subtitles?');
  await expect(page.getByRole('option', { name: /Yes, Cue can: Captions/ })).toBeVisible();
  await box.press('Enter');
  await expect(page).toHaveURL(/\/dashboard\/tools\?tool=captions/);
});

async function freshAccount(browser: Browser): Promise<{ page: Page; id: string; close: () => Promise<void> }> {
  const email = `find-${Date.now()}@test.local`;
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT });
  const page = await ctx.newPage();
  const signup = await page.request.post(`${API_URL}/api/auth/signup`, { data: { name: 'Find Tester', email, password: 'TestPass123' } });
  expect(signup.ok()).toBeTruthy();
  mongo(`db.users.updateOne({email:"${email}"},{$set:{emailVerified:true,"onboarding.skippedAt":new Date()}})`);
  const id = mongo(`print(db.users.findOne({email:"${email}"})._id.toString())`);
  await page.goto('/signin');
  await page.getByPlaceholder('you@example.com').fill(email);
  await page.getByPlaceholder('Enter your password').fill('TestPass123');
  await page.getByPlaceholder('Enter your password').press('Enter');
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 120_000 });
  const close = async () => {
    mongo(`const u=ObjectId("${id}"); const p=db.projects.find({userId:u}).toArray().map((x)=>x._id); db.clips.deleteMany({userId:u}); db.recordings.deleteMany({projectId:{$in:p}}); db.projects.deleteMany({userId:u}); db.users.deleteOne({_id:u})`);
    await ctx.close();
  };
  return { page, id, close };
}

test('Getting started: never opens by itself, ticks from real data', async ({ browser }) => {
  test.setTimeout(240_000);
  const { page, id, close } = await freshAccount(browser);
  try {
    await page.goto('/dashboard');
    const launcher = page.getByTestId('checklist-launcher');
    await expect(launcher).toContainText('0/4', { timeout: 60_000 });
    await expect(page.getByTestId('checklist-panel')).toHaveCount(0);

    // A take (studio or upload) ticks "Record or upload".
    const rec = mongo(`const u=ObjectId("${id}"); const p=db.projects.insertOne({userId:u,name:"Show",recordings:[],edits:[],exports:[],createdAt:new Date(),updatedAt:new Date()}).insertedId; print(db.recordings.insertOne({projectId:p,name:"Take",duration:30,status:"ready",tracks:[],trackIds:[],createdAt:new Date(),updatedAt:new Date()}).insertedId.toString())`);
    await page.reload();
    await expect(launcher).toContainText('1/4', { timeout: 60_000 });
    await expect(page.getByTestId('checklist-panel')).toHaveCount(0);

    // A suggested clip (the automatic results) ticks "Get clips".
    mongo(`db.clips.insertOne({userId:ObjectId("${id}"),recordingId:ObjectId("${rec}"),title:"Moment",startSec:1,endSec:20,status:"suggested",score:60,createdAt:new Date(),updatedAt:new Date()})`);
    await page.reload();
    await launcher.click({ timeout: 60_000 });
    const panel = page.getByTestId('checklist-panel');
    await expect(panel.getByText('2 of 4 done')).toBeVisible();
    await expect(panel.locator('[data-item="take"][data-done]')).toBeVisible();
    await expect(panel.locator('[data-item="clips"][data-done]')).toBeVisible();
    await expect(panel.locator('[data-item="post"][data-done]')).toHaveCount(0);

    // Hide: the launcher goes, and stays gone after a reload.
    await panel.getByRole('button', { name: 'Hide this list' }).click();
    await expect(launcher).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Today in your studio' })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('checklist-launcher')).toHaveCount(0);
  } finally {
    await close();
  }
});
