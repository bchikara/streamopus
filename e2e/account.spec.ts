import { test, expect } from './support/test';
import { API_URL, E2E, SIGNED_OUT, mongo, signIn } from './support/helpers';

test('old pages redirect to the three places and Settings', async ({ page }) => {
  await signIn(page);
  for (const [from, to] of [['/dashboard/account', '/dashboard/settings'], ['/dashboard/profile', '/dashboard/settings'], ['/dashboard/analytics', '/dashboard/publish\\?tab=results'],['/dashboard/hosting', '/dashboard'], ['/dashboard/grow', '/dashboard/publish#publisher'], ['/dashboard/library?tab=comments', '/dashboard/publish\\?tab=comments'], ['/dashboard/library?tab=posts', '/dashboard/publish'], ['/dashboard/projects', '/dashboard/library']] as const) {
    await page.goto(from);
    await expect(page).toHaveURL(new RegExp(`${to}$`), { timeout: 120_000 });
  }
});

test('account menu opens Settings; rename; data download', async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Account menu' }).click({ timeout: 120_000 });
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible({ timeout: 120_000 });
  const before = mongo(`print(db.users.findOne({email:"${E2E.email}"}).name)`);
  try {
    await page.getByLabel('Your name').fill('E2E Renamed Host');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible();
    expect(mongo(`print(db.users.findOne({email:"${E2E.email}"}).name)`)).toBe('E2E Renamed Host');
    await page.getByRole('link', { name: 'Privacy & data' }).click();
    const download = page.waitForEvent('download', { timeout: 60_000 });
    await page.getByRole('button', { name: 'Download my data' }).click();
    expect((await download).suggestedFilename()).toMatch(/^cue-data-.*\.json$/);
  } finally { mongo(`db.users.updateOne({email:"${E2E.email}"},{$set:{name:"${before}"}})`); }
});

test('settings: grouped sections, old section names, search, Help & guides', async ({ page }) => {
  await signIn(page);
  // Old ?s= names from emails, help guides and OAuth returns open the renamed sections.
  for (const [s, heading] of [['connected', 'Publishing accounts'], ['tools', 'Meeting tools'], ['meetings', 'Meeting rules'], ['live', 'Live sources']] as const) {
    await page.goto(`/dashboard/settings?s=${s}`);
    await expect(page.locator('#settings-h')).toHaveText(heading, { timeout: 120_000 });
  }
  const nav = page.getByRole('navigation', { name: 'Settings sections' });
  for (const group of ['Workspace', 'Connections', 'Meetings', 'This device', 'Privacy & AI']) await expect(nav.getByText(group, { exact: true })).toBeVisible();
  await page.getByTestId('settings-search').fill('noise');
  await page.getByTestId('settings-search-results').getByRole('link', { name: /Audio/ }).click();
  await expect(page.locator('#settings-h')).toHaveText('Audio');
  await page.getByRole('button', { name: 'Account menu' }).click();
  await expect(page.getByRole('menuitem', { name: 'Help & guides' })).toHaveAttribute('href', '/help/connect');
});

test('delete account removes the account and what it owns', async ({ browser }) => {
  // A throwaway account, never the test host.
  const email = `delete-me-${Date.now()}@test.local`;
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT });
  const page = await ctx.newPage();
  const signup = await page.request.post(`${API_URL}/api/auth/signup`, { data: { name: 'Delete Me', email, password: 'TestPass123' } });
  expect(signup.ok()).toBeTruthy();
  mongo(`db.users.updateOne({email:"${email}"},{$set:{emailVerified:true}})`);
  const id = mongo(`print(db.users.findOne({email:"${email}"})._id.toString())`);
  mongo(`db.setups.insertOne({userId:ObjectId("${id}"),name:"x",isDefault:true,quality:"720p",destinations:[],scenes:[],createdAt:new Date(),updatedAt:new Date()}); db.sessions.insertOne({userId:ObjectId("${id}"),name:"x",date:new Date(),startTime:"10:00",endTime:"11:00",timezone:"UTC",status:"scheduled",createdAt:new Date(),updatedAt:new Date()})`);
  try {
    await page.goto('/signin');
    await page.getByPlaceholder('you@example.com').fill(email);
    await page.getByPlaceholder('Enter your password').fill('TestPass123');
    await page.getByPlaceholder('Enter your password').press('Enter');
    await page.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 120_000 });
    await page.goto('/dashboard/settings?s=privacy');
    await page.getByRole('button', { name: 'Delete my account' }).click({ timeout: 120_000 });
    const confirm = page.getByRole('button', { name: 'Delete everything' });
    await expect(confirm).toBeDisabled();
    await page.getByLabel(/Type delete/).fill('delete');
    // Deleting the account asks for the password again (re-authentication).
    await page.getByLabel('Your password').fill('TestPass123');
    await confirm.click();
    await page.waitForURL((u) => u.pathname === '/', { timeout: 60_000 });
    expect(mongo(`const u=ObjectId("${id}"); print([db.users.countDocuments({_id:u}), db.setups.countDocuments({userId:u}), db.sessions.countDocuments({userId:u})].join(","))`)).toBe('0,0,0');
  } finally {
    mongo(`const u=ObjectId("${id}"); db.users.deleteOne({_id:u}); db.setups.deleteMany({userId:u}); db.sessions.deleteMany({userId:u})`);
    await ctx.close();
  }
});
