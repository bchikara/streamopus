/**
 * First-run onboarding (prod-onboarding): a brand-new account is sent to the
 * two start questions, the answers shape home (solo hides the guest link),
 * Getting started opens only from its app bar launcher with four steps, and
 * recording a test take ticks the first one from server data. Also: Skip, dismiss, and Settings
 * bringing the list back. Uses a throwaway account, never the test host.
 */
import { test, expect } from './support/test';
import { SIGNED_OUT, mongo, API_URL } from './support/helpers';
import type { Browser, Page } from '@playwright/test';

const API = API_URL;

async function newAccount(browser: Browser, tag: string): Promise<{ page: Page; id: string; email: string; close: () => Promise<void> }> {
  const email = `onboard-${tag}-${Date.now()}@test.local`;
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT, permissions: ['camera', 'microphone'] });
  const page = await ctx.newPage();
  const signup = await page.request.post(`${API}/api/auth/signup`, { data: { name: 'Onboard Tester', email, password: 'TestPass123' } });
  expect(signup.ok()).toBeTruthy();
  mongo(`db.users.updateOne({email:"${email}"},{$set:{emailVerified:true}})`);
  const id = mongo(`print(db.users.findOne({email:"${email}"})._id.toString())`);
  await page.goto('/signin');
  await page.getByPlaceholder('you@example.com').fill(email);
  await page.getByPlaceholder('Enter your password').fill('TestPass123');
  await page.getByPlaceholder('Enter your password').press('Enter');
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 120_000 });
  const close = async () => {
    mongo(`const u=ObjectId("${id}"); const p=db.projects.find({userId:u}).toArray().map((x)=>x._id); db.recordings.deleteMany({projectId:{$in:p}}); db.projects.deleteMany({userId:u}); db.sessions.deleteMany({userId:u}); db.users.deleteOne({_id:u})`);
    await ctx.close();
  };
  return { page, id, email, close };
}

test('new account: questions, then a checklist that ticks itself after a test take', async ({ browser }) => {
  test.setTimeout(300_000);
  const { page, id, close } = await newAccount(browser, 'take');
  try {
    // Home sends a new account to the two questions.
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/dashboard\/start$/, { timeout: 120_000 });
    const cont = page.getByRole('button', { name: 'Continue' });
    await expect(cont).toBeDisabled();
    await page.getByRole('radio', { name: /A podcast/ }).click();
    await page.getByRole('radio', { name: /^Solo/ }).click();
    await cont.click();
    await expect(page).toHaveURL(/\/dashboard$/, { timeout: 60_000 });
    expect(mongo(`const o=db.users.findOne({_id:ObjectId("${id}")}).onboarding; print(o.making+","+o.company+","+Boolean(o.answeredAt))`)).toBe('podcast,solo,true');

    // Defaults applied on this computer: podcast counts down 3 s at 1080p.
    expect(await page.evaluate(() => localStorage.getItem('cue:record-countdown-sec'))).toBe('3');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('cue:recording-quality') ?? '{}').videoQuality)).toBe('1080p');

    // Getting started never opens by itself: only its launcher in the app bar (owner, 2026-12-19).
    await expect(page.getByTestId('checklist-launcher')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('checklist-panel')).toHaveCount(0);
    await page.getByTestId('checklist-launcher').click();
    const list = page.getByTestId('checklist-panel');
    await expect(list.getByText('0 of 4 done')).toBeVisible();
    await expect(list.locator('[data-item]')).toHaveCount(4);
    await page.getByTestId('checklist-launcher').click();
    // Solo: no guest link key; podcast: no Go live key.
    await expect(page.getByRole('button', { name: /Copy guest link/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Go live/ })).toHaveCount(0);

    // Record a first take: home's one action (Start recording) goes through the green room into the studio.
    await page.getByRole('button', { name: 'Start recording', exact: true }).first().click();
    await expect(page).toHaveURL(/\/studio\//, { timeout: 120_000 });
    await page.getByRole('button', { name: /Enter studio/i }).click({ timeout: 120_000 });
    await page.getByRole('button', { name: /^Record$/ }).click({ timeout: 120_000 });
    await expect(page.getByText(/Recording/).first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(6_000);
    await page.getByRole('button', { name: /^Stop/ }).first().click();
    await expect.poll(() => mongo(`const p=db.projects.find({userId:ObjectId("${id}")}).toArray().map((x)=>x._id); print(db.recordings.countDocuments({projectId:{$in:p}}))`), { timeout: 150_000 }).not.toBe('0');

    // Back home: the first step is ticked from server data, and the milestone is stored.
    await page.goto('/dashboard');
    await page.getByTestId('checklist-launcher').click({ timeout: 60_000 });
    const after = page.getByTestId('checklist-panel');
    await expect(after.getByText('1 of 4 done')).toBeVisible({ timeout: 60_000 });
    await expect(after.locator('[data-item="take"][data-done]')).toBeVisible();
    expect(mongo(`print(Boolean(db.users.findOne({_id:ObjectId("${id}")}).activation.firstTakeAt))`)).toBe('true');

    // Dismiss, then Settings brings it back.
    await after.getByRole('button', { name: 'Hide this list' }).click();
    await expect(page.getByTestId('checklist-launcher')).toHaveCount(0);
    await page.goto('/dashboard/settings?s=making');
    await expect(page.getByRole('radio', { name: 'A podcast' })).toHaveAttribute('aria-checked', 'true', { timeout: 60_000 });
    await page.getByRole('button', { name: 'Show it again' }).click();
    await expect(page.getByText('Getting started is back in the top bar.')).toBeVisible();
  } finally {
    await close();
  }
});

test('skip keeps every key on home and never asks again', async ({ browser }) => {
  const { page, id, close } = await newAccount(browser, 'skip');
  try {
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/dashboard\/start$/, { timeout: 120_000 });
    await page.getByRole('button', { name: 'Skip for now' }).click();
    await expect(page).toHaveURL(/\/dashboard$/, { timeout: 60_000 });
    expect(mongo(`print(Boolean(db.users.findOne({_id:ObjectId("${id}")}).onboarding.skippedAt))`)).toBe('true');
    await expect(page.getByTestId('checklist-launcher')).toContainText('0/4', { timeout: 60_000 });
    await expect(page.getByRole('button', { name: /Copy guest link/ })).toBeVisible();
    await page.reload();
    await expect(page).toHaveURL(/\/dashboard$/);
  } finally {
    await close();
  }
});

test('empty Setups offers the template the answers point at', async ({ browser }) => {
  const { page, close } = await newAccount(browser, 'setups');
  try {
    await page.goto('/dashboard/start');
    await page.getByRole('radio', { name: /A live stream/ }).click({ timeout: 120_000 });
    await page.getByRole('radio', { name: /^Solo/ }).click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/dashboard$/, { timeout: 60_000 });
    await page.goto('/dashboard/setups');
    await expect(page.getByText('No setups yet.')).toBeVisible({ timeout: 120_000 });
    await expect(page.getByRole('button', { name: 'Start with Gaming' })).toBeVisible();
  } finally {
    await close();
  }
});
