import fs from 'node:fs';
import { test, expect, type Page } from './support/test';
import { E2E, mongo } from './support/helpers';

/**
 * Publish > Performance (backend services/social/metrics/performance.ts):
 * stub results (published posts on the fake platforms with the daily readings
 * the metrics sweep stores, written straight to this stack's database) show
 * as rows, rollups per platform and show, top content and "what worked";
 * the CSV downloads with the same rows. Rows are tagged "E2E perf" and
 * removed at the end.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const TAG = 'E2E perf';

async function workspaceOf(page: Page): Promise<string> {
  // Listing the workspaces makes the personal one if it is missing.
  await page.evaluate(async (api) => { await fetch(`${api}/api/workspaces`, { credentials: 'include', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } }); }, API);
  return mongo(`const u = db.users.findOne({email:"${E2E.email}"}); const w = (u.currentWorkspaceId && db.workspaces.findOne({_id:u.currentWorkspaceId,"members.userId":u._id})) || db.workspaces.findOne({personalOf:u._id}); print(String(w._id))`);
}

/** Eight posts on three platforms over the last 20 days, two readings each; clips of different lengths so "what worked" has a winner. */
function seed(ws: string): void {
  mongo(`
const u = db.users.findOne({email:"${E2E.email}"});
const wsId = ObjectId("${ws}");
const show = db.projects.insertOne({userId:u._id, workspaceId:wsId, name:"${TAG} show", createdAt:new Date(), updatedAt:new Date()}).insertedId;
const day = (o) => new Date(Date.now() + o * 86400000).toISOString().slice(0, 10);
const specs = [
  ["youtube", 40, "Why do shows fail?", 4000], ["youtube", 45, "What would you change?", 5200], ["youtube", 50, "How did it start?", 4800],
  ["youtube", 120, "This is a long one.", 600], ["youtube", 130, "Another long one.", 700], ["youtube", 140, "The last long one.", 650],
  ["tiktok", 35, "Can you guess?", 90000], ["tiktok", 125, "Plain opening.", 9000],
];
specs.forEach(([platform, len, hook, views], i) => {
  const clip = db.clips.insertOne({recordingId:new ObjectId(), projectId:show, userId:u._id, startSec:0, endSec:len, transcript:hook + " More words follow.", title:"${TAG} clip " + i, score:60, moment:{label: len < 60 ? "insight" : "story"}}).insertedId;
  const post = db.socialposts.insertOne({workspaceId:wsId, userId:u._id, accountId:new ObjectId(), platform, accountName:"Stub " + platform, projectId:show,
    source:{kind:"clip", id:clip, name:"${TAG} clip " + i}, status:"published", publishedAt:new Date(Date.now() - (10 + i) * 86400000), progress:1, attempts:0, jobSeq:0,
    url:"https://example.test/" + i, youtube:{title:"${TAG} post " + i}, tiktok:{title:"${TAG} post " + i}, createdAt:new Date(), updatedAt:new Date(),
    metrics:{lastAt:new Date(), latest:{views, likes:Math.round(views/20), avgViewSec:Math.round(len/2)}}}).insertedId;
  [[-9 - i, 0.1], [-1, 1]].forEach(([o, f]) => db.postmetricsnapshots.insertOne({postId:post, workspaceId:wsId, userId:u._id, accountId:new ObjectId(), platform, day:day(o), takenAt:new Date(),
    values:{views:Math.round(views*f), likes:Math.round(views*f/20), comments:Math.round(views*f/200), shares:Math.round(views*f/400), ...(platform === "youtube" ? {watchMinutes:Math.round(views*f*len/120)} : {})}, expiresAt:new Date(Date.now()+30*86400000)}));
});
print("ok")`);
}

function cleanup(): void {
  mongo(`const show = db.projects.findOne({name:"${TAG} show"}); if (show) { const posts = db.socialposts.find({projectId:show._id}).toArray().map((p) => p._id); db.postmetricsnapshots.deleteMany({postId:{$in:posts}}); db.socialposts.deleteMany({_id:{$in:posts}}); db.clips.deleteMany({projectId:show._id}); db.projects.deleteMany({_id:show._id}); }`);
}

test.afterAll(cleanup);

test('the performance page shows the stub results and downloads them as CSV', async ({ page }) => {
  await page.goto('/dashboard/publish');
  cleanup();
  seed(await workspaceOf(page));
  await page.goto('/dashboard/publish?tab=performance');
  await expect(page.getByTestId('performance-view')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('performance-row').filter({ hasText: TAG })).toHaveCount(8, { timeout: 30_000 });
  await expect(page.getByRole('region', { name: 'By platform' })).toContainText('TikTok');
  await expect(page.getByRole('region', { name: 'By show' })).toContainText(`${TAG} show`);
  await expect(page.getByTestId('top-content').locator('li').first()).toContainText(`${TAG} clip 6`);
  await expect(page.getByTestId('what-worked')).toContainText('Clips 30-60 s long got');

  const download = page.waitForEvent('download');
  await page.getByTestId('performance-csv').click();
  const file = await (await download).path();
  const csv = fs.readFileSync(String(file), 'utf8');
  const lines = csv.trim().split('\r\n');
  expect(lines[0]).toContain('published_at,platform,account,show,title');
  expect(lines.filter((l) => l.includes(`${TAG} show`))).toHaveLength(8);
  expect(csv).toContain(`${TAG} post 1`);
});
