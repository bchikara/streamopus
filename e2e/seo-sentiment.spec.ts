import { test, expect, type Page } from './support/test';
import { E2E, mongo } from './support/helpers';

/**
 * Post copy hints in the composer and comment mood (ana-seo-sentiment), on
 * the fake platforms (backend SOCIAL_STUB=1, no ANTHROPIC_API_KEY so "Fix it"
 * uses Cue's rules). A ready export and a published post with comments are
 * written straight to this stack's database, tagged "E2E seo" and removed at
 * the end.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const TAG = 'E2E seo';
type Json = Record<string, unknown>;

async function call(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; body: Json }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> };
  }, { api: API, method, url, body });
}

async function connectYoutube(page: Page): Promise<string> {
  const c = await call(page, 'POST', '/api/social/accounts/youtube/connect', { purposes: ['publish', 'engage'] });
  expect(c.status).toBe(200);
  await page.goto(String(c.body.url));
  await page.waitForURL(/\/dashboard\/settings/);
  const accs = (await call(page, 'GET', '/api/social/accounts')).body.accounts as Array<{ id: string; platform: string }>;
  return accs.find((a) => a.platform === 'youtube')?.id ?? '';
}

function workspaceOf(): string {
  return mongo(`const u = db.users.findOne({email:"${E2E.email}"}); const w = (u.currentWorkspaceId && db.workspaces.findOne({_id:u.currentWorkspaceId,"members.userId":u._id})) || db.workspaces.findOne({personalOf:u._id}); print(String(w._id))`);
}

/** A show with a ready export (no file needed to open the composer) and a published post with five comments. */
function seed(ws: string, accountId: string): void {
  mongo(`
const u = db.users.findOne({email:"${E2E.email}"});
const wsId = ObjectId("${ws}");
const acc = ObjectId("${accountId}");
const show = db.projects.insertOne({userId:u._id, workspaceId:wsId, name:"${TAG} show", createdAt:new Date(), updatedAt:new Date()}).insertedId;
db.exports.insertOne({projectId:show, recordingId:new ObjectId(), userId:u._id, name:"${TAG} cut", status:"ready", kind:"video", format:"mp4", durationSec:42,
  files:[{key:"exports/e2e-seo/cut.mp4", sizeBytes:1048576, contentType:"video/mp4"}], createdAt:new Date(), updatedAt:new Date()});
const post = db.socialposts.insertOne({workspaceId:wsId, userId:u._id, accountId:acc, platform:"youtube", accountName:"Stub", projectId:show,
  source:{kind:"export", id:new ObjectId(), name:"${TAG} cut"}, status:"published", publishedAt:new Date(), progress:1, attempts:0, jobSeq:0,
  remoteId:"e2eseo1", youtube:{title:"${TAG} post"}, createdAt:new Date(), updatedAt:new Date()}).insertedId;
const lines = [["Loved this, thank you so much!", "praise"], ["Great episode, really helpful", "praise"], ["What microphone do you use?", "question"], ["This was boring", "negative"], ["Watched it on the train", "other"]];
lines.forEach(([text, category], i) => db.engagecomments.insertOne({workspaceId:wsId, accountId:acc, platform:"youtube", externalId:"e2eseo-c" + i, threadId:"e2eseo-c" + i,
  remoteVideoId:"e2eseo1", postId:post, author:{handle:"fan" + i, platformId:"x"}, text, writtenAt:new Date(Date.now() - i * 60000), category, reason:"", status:"new",
  purgeAt:new Date(Date.now() + 30 * 86400000), createdAt:new Date(), updatedAt:new Date()}));
print("ok")`);
}

function cleanup(): void {
  mongo(`const show = db.projects.findOne({name:"${TAG} show"}); if (show) { const posts = db.socialposts.find({projectId:show._id}).toArray().map((p) => p._id); db.engagecomments.deleteMany({postId:{$in:posts}}); db.socialposts.deleteMany({_id:{$in:posts}}); db.exports.deleteMany({projectId:show._id}); db.projects.deleteMany({_id:show._id}); }`);
}

test.afterAll(cleanup);

test('composer: search hints check as you type, Fix it rewrites with the rules, Undo puts it back', async ({ page }) => {
  await page.goto('/dashboard/publish');
  cleanup();
  const accountId = await connectYoutube(page);
  seed(workspaceOf(), accountId);
  await page.goto('/dashboard/publish');
  await page.getByTestId('posts-new').click();
  await page.getByTestId('new-post-source').filter({ hasText: `${TAG} cut` }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByTestId('publish-account').first().click();
  const hints = dialog.getByTestId('seo-hints');
  await expect(hints).toBeVisible();
  await dialog.getByTestId('yt-title').fill('Hi');
  await dialog.getByTestId('yt-description').fill('Sponsorship pricing for podcasts.');
  await expect(hints.getByTestId('seo-score')).toContainText(/\d+ of \d+ done/);
  await hints.getByRole('button', { name: /Search and reach/ }).click();
  await hints.getByTestId('seo-keyword').fill('podcast sponsorship');
  await expect(hints.getByTestId('seo-check').filter({ hasText: 'Keyword in the title' })).toHaveAttribute('data-ok', 'no');
  const before = await hints.getByTestId('seo-score').innerText();
  await hints.getByTestId('seo-fix').click();
  await expect(hints.getByTestId('seo-fixed-by')).toContainText("Cue's rules");
  await expect(dialog.getByTestId('yt-title')).toHaveValue(/Podcast sponsorship/i);
  await expect(hints.getByTestId('seo-check').filter({ hasText: 'Keyword in the title' })).toHaveAttribute('data-ok', 'yes');
  await expect(hints.getByTestId('seo-score')).not.toHaveText(before);
  await hints.getByTestId('seo-undo').click();
  await expect(dialog.getByTestId('yt-title')).toHaveValue('Hi');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
});

test('comments: the mood of a seeded post, per show and per post, and its open question', async ({ page }) => {
  await page.goto('/dashboard/publish?tab=comments');
  const panel = page.getByTestId('mood-panel');
  await expect(panel).toBeVisible({ timeout: 60_000 });
  const group = panel.getByTestId('mood-group').filter({ hasText: `${TAG} show` });
  await group.click();
  await expect(panel.getByTestId('mood-title')).toHaveText(`${TAG} show`);
  await panel.getByTestId('mood-group').filter({ hasText: `${TAG} post` }).click();
  await expect(panel.getByTestId('mood-title')).toHaveText(`${TAG} post`);
  const counts = panel.getByTestId('mood-counts');
  await expect(counts.locator('[data-mood="positive"]')).toContainText('2');
  await expect(counts.locator('[data-mood="question"]')).toContainText('1');
  await expect(counts.locator('[data-mood="negative"]')).toContainText('1');
  await expect(counts.locator('[data-mood="neutral"]')).toContainText('1');
  await expect(panel.getByTestId('mood-line')).toContainText('Mostly positive.');
  await panel.getByTestId('mood-questions-toggle').click();
  await panel.getByTestId('mood-questions').getByRole('button', { name: /What microphone do you use/ }).click();
  await expect(page.getByTestId('comment-row').filter({ hasText: 'What microphone do you use?' })).toHaveAttribute('aria-current', 'true');
});
