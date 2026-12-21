import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, mongo, signIn, API_URL } from './support/helpers';

/**
 * The Library flows that replaced the old show page: add a recording into a
 * new show, rename, move and delete it; the Transcript tab with two named
 * speakers; Plan & usage; the old show address. Every test removes what it
 * made. The transcript is written straight to the database, so no
 * transcription service is needed (CI has none).
 */

const user = () => `db.users.findOne({email:"${E2E.email}"})._id`;
const showIdByName = (name: string) => mongo(`const p=db.projects.findOne({userId:${user()},name:"${name}"}); print(p?p._id.toString():"")`);

async function api(page: Page, method: string, url: string, body?: unknown) {
  return page.evaluate(async ({ method, url, body, api }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return r.json();
  }, { method, url, body, api: API_URL });
}

async function dropShows(page: Page, ...names: string[]) {
  for (const n of names) {
    // Every show by that name (an interrupted run can leave more than one).
    for (let id = showIdByName(n), guard = 0; id && guard < 10; id = showIdByName(n), guard++) await api(page, 'DELETE', `/api/projects/${id}`);
  }
}

test('add a recording to a new show, rename, move and delete it', async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard/library');
  await dropShows(page, 'E2E library show', 'E2E move target'); // leftovers from an interrupted run
  try {
    await api(page, 'POST', '/api/projects', { name: 'E2E move target' });
    await page.getByRole('button', { name: 'Add recordings' }).click();
    const sheet = page.getByRole('dialog', { name: 'Add recordings' });
    await sheet.getByRole('combobox').first().selectOption('__new__');
    await sheet.getByLabel('Name of the new show').fill('E2E library show');
    await sheet.locator('input[type=file]').setInputFiles(path.join(__dirname, 'fixtures/short-clip.mp4'));
    await sheet.getByRole('button', { name: /Add 1 file/ }).click();
    await sheet.getByRole('button', { name: 'Done' }).click({ timeout: 60_000 });

    // The row's link: the upload toast also says "short-clip.mp4" and is on the page before the list refreshes.
    await page.getByRole('link', { name: /^short-clip\.mp4/ }).click();
    await page.waitForURL(/\/dashboard\/library\/rec-/);
    await page.getByRole('button', { name: 'Rename short-clip.mp4' }).click();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('E2E renamed take');
    await page.keyboard.press('Enter');
    await expect.poll(() => mongo(`print(db.recordings.countDocuments({name:"E2E renamed take"}))`)).toBe('1');

    await page.getByTestId('session-more').click();
    await page.getByRole('menuitem', { name: 'Move to another show' }).click();
    await page.getByLabel('Move to show').selectOption({ label: 'E2E move target' });
    await expect(page.getByRole('status').filter({ hasText: 'Moved to E2E move target' })).toBeVisible();
    expect(mongo(`const r=db.recordings.findOne({name:"E2E renamed take"}); print(db.projects.findOne({_id:r.projectId}).name)`)).toBe('E2E move target');

    await page.getByTestId('session-more').click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('button', { name: 'Move to Trash' }).click();
    await page.waitForURL(/\/dashboard\/library\?show=/);
    expect(mongo(`print(db.recordings.countDocuments({name:"E2E renamed take", deletedAt:null}))`)).toBe('0');
    expect(mongo(`print(db.recordings.countDocuments({name:"E2E renamed take", deletedAt:{$type:"date"}}))`)).toBe('1');
  } finally {
    await dropShows(page, 'E2E library show', 'E2E move target');
  }
});

test('transcript: speakers by name, search, and names in the subtitles', async ({ page }) => {
  await signIn(page);
  const ids = mongo(`
    const u=${user()};
    const p=db.projects.insertOne({userId:u,name:"E2E transcript show",description:"",recordings:[],edits:[],exports:[],createdAt:new Date(),updatedAt:new Date()}).insertedId;
    const r=db.recordings.insertOne({projectId:p,name:"Two voices",status:"ready",duration:12,tracks:[],transcriptStatus:"completed",createdAt:new Date(),updatedAt:new Date()}).insertedId;
    const w=(s,e,t,who)=>({start:s,end:e,text:t,speaker:who});
    db.transcripts.insertOne({recordingId:r,language:"en",duration:12,translations:[],generatedAt:new Date(),fullText:"",
      words:[w(0.2,0.6,"Welcome","Maya"),w(0.7,1.0,"to","Maya"),w(1.1,1.5,"the","Maya"),w(1.6,2.0,"show.","Maya"),
             w(4.2,4.6,"Thanks","Sam"),w(4.7,5.0,"for","Sam"),w(5.1,5.6,"having","Sam"),w(5.7,6.0,"me.","Sam")]});
    print(p.toString()+" "+r.toString())`);
  const [showId, recId] = ids.split(' ');
  try {
    await page.goto(`/dashboard/library/rec-${recId}`);
    await page.getByRole('tab', { name: 'Transcript' }).click();
    const panel = page.getByRole('region', { name: 'Transcript' });
    await expect(panel.getByText('Maya', { exact: true })).toBeVisible();
    await expect(panel.getByText('Sam', { exact: true })).toBeVisible();
    await expect(panel.getByText('Thanks for having me.')).toBeVisible();
    await panel.getByPlaceholder('Search what was said').fill('having');
    await expect(panel.getByRole('status')).toHaveText(/1 line with/);
    await panel.getByPlaceholder('Search what was said').fill('');
    // Files: the Download card (components/tape/edit/captions/FileDownloads.tsx), with speaker names asked for.
    await panel.getByTestId('take-files-open').click();
    await panel.getByTestId('caption-speakers').check();
    const [file] = await Promise.all([page.waitForEvent('download'), panel.getByTestId('caption-srt').click()]);
    const srt = readFileSync(await file.path(), 'utf8');
    expect(srt).toContain('Maya: Welcome to the show.');
    expect(srt).toContain('Sam: Thanks for having me.');
  } finally {
    mongo(`db.transcripts.deleteMany({recordingId:ObjectId("${recId}")}); db.recordings.deleteOne({_id:ObjectId("${recId}")}); db.projects.deleteOne({_id:ObjectId("${showId}")})`);
  }
});

test('plan & usage shows what was counted this month', async ({ page }) => {
  await signIn(page);
  const period = new Date().toISOString().slice(0, 7);
  const before = mongo(`const u=db.usages.findOne({userId:${user()},period:"${period}"}); print(u?u.aiSeconds:0)`);
  try {
    mongo(`db.usages.updateOne({userId:${user()},period:"${period}"},{$set:{aiSeconds:1800}},{upsert:true})`);
    await page.goto('/dashboard/settings?s=plan');
    // The plan's hours come from config/plans.ts (trial 5 h today): read them, then check the 30 minutes counted.
    const used = page.getByText(/^30 min of \d+(\.\d+)? h$/).first();
    await expect(used).toBeVisible();
    const hours = Number(/of ([\d.]+) h/.exec((await used.textContent()) ?? '')?.[1]);
    await expect(page.getByText(`${hours - 0.5} h left`).first()).toBeVisible();
    // The usage block names whose hours these are ("Used in your trial", or the plan's).
    await expect(page.getByRole('heading', { name: /^Used in your / })).toBeVisible();
  } finally {
    mongo(`db.usages.updateOne({userId:${user()},period:"${period}"},{$set:{aiSeconds:${Number(before) || 0}}})`);
  }
});

test('the old show address opens that show in the Library', async ({ page }) => {
  await signIn(page);
  const id = mongo(`print(db.projects.findOne({userId:${user()}})._id.toString())`);
  await page.goto(`/dashboard/projects/${id}`);
  await page.waitForURL(new RegExp(`/dashboard/library\\?show=${id}`));
});
