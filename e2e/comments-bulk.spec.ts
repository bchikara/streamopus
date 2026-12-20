import { test, expect, type Page } from './support/test';
import { E2E, mongo } from './support/helpers';

/**
 * Sending several drafted replies at once from Publish > Comments (tracker
 * ux-bulk-quick-wins), on the fake platforms (backend SOCIAL_STUB=1):
 * - only comments with a reply written get a checkbox (never spam, never an
 *   empty reply);
 * - tick two and "Send selected": both are sent, each reports its result,
 *   and they leave the list;
 * - "Approve all shown" first shows a review with the count and platforms,
 *   then sends the rest; the comment with no draft is never sent.
 * Comments are written straight to this stack's database, tagged, and
 * removed at the end.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const TAG = 'E2E bulk';
type Json = Record<string, unknown>;

async function call(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; body: Json }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> };
  }, { api: API, method, url, body });
}

async function stubOn(page: Page): Promise<boolean> {
  return (await call(page, 'GET', '/api/social/stub/broadcasts')).status === 200;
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

/** A published post with six comments: four drafted, one with no draft, one spam (drafted, never sendable). */
function seed(ws: string, accountId: string): void {
  mongo(`
const u = db.users.findOne({email:"${E2E.email}"});
const wsId = ObjectId("${ws}");
const acc = ObjectId("${accountId}");
db.engagecomments.deleteMany({accountId:acc});
const show = db.projects.insertOne({userId:u._id, workspaceId:wsId, name:"${TAG} show", createdAt:new Date(), updatedAt:new Date()}).insertedId;
const post = db.socialposts.insertOne({workspaceId:wsId, userId:u._id, accountId:acc, platform:"youtube", accountName:"Stub", projectId:show,
  source:{kind:"export", id:new ObjectId(), name:"${TAG} cut"}, status:"published", publishedAt:new Date(), progress:1, attempts:0, jobSeq:0,
  remoteId:"e2ebulk1", youtube:{title:"${TAG} post"}, createdAt:new Date(), updatedAt:new Date()}).insertedId;
const rows = [["bulkfan0", "Loved it", "praise", "Thank you!"], ["bulkfan1", "Great one", "praise", "Thanks for watching!"], ["bulkfan2", "Which mic?", "question", "A Shure SM7B."],
  ["bulkfan3", "Nice", "other", "Glad you liked it."], ["bulkfan4", "Hmm", "other", null], ["bulkfan5", "buy followers here", "spam", "No thanks."]];
rows.forEach(([handle, text, category, draft], i) => db.engagecomments.insertOne({workspaceId:wsId, accountId:acc, platform:"youtube", externalId:"e2ebulk-c" + i, threadId:"e2ebulk-c" + i,
  remoteVideoId:"e2ebulk1", postId:post, author:{handle, platformId:"x"}, text, writtenAt:new Date(Date.now() - i * 60000), category, reason:"", status:"new",
  ...(draft ? {draft:{text:draft, by:"rules", at:new Date()}} : {}), purgeAt:new Date(Date.now() + 30 * 86400000), createdAt:new Date(), updatedAt:new Date()}));
print("ok")`);
}

function cleanup(): void {
  mongo(`const show = db.projects.findOne({name:"${TAG} show"}); if (show) { const posts = db.socialposts.find({projectId:show._id}).toArray().map((p) => p._id); db.engagecomments.deleteMany({postId:{$in:posts}}); db.engagelogs.deleteMany({commentExternalId:/^e2ebulk-/}); db.socialposts.deleteMany({_id:{$in:posts}}); db.projects.deleteMany({_id:show._id}); }`);
}

const statusOf = (handle: string) => mongo(`print(db.engagecomments.findOne({"author.handle":"${handle}"}).status)`);

test.afterAll(cleanup);

test('send selected drafted replies, then approve all shown after a review', async ({ page }) => {
  await page.goto('/dashboard/publish');
  test.skip(!(await stubOn(page)), 'needs SOCIAL_STUB on the API');
  cleanup();
  const accountId = await connectYoutube(page);
  seed(workspaceOf(), accountId);
  await page.goto('/dashboard/publish?tab=comments');

  // Ticks only where a reply is written and the comment is not spam: 4 of 6.
  await expect(page.getByTestId('comment-row')).toHaveCount(6);
  await expect(page.getByTestId('comment-tick')).toHaveCount(4);
  await expect(page.getByTestId('bulk-approve-all')).toHaveText('Approve all shown (4)');

  await page.getByRole('checkbox', { name: 'Select the reply to bulkfan0' }).check();
  await page.getByRole('checkbox', { name: 'Select the reply to bulkfan1' }).check();
  await page.getByTestId('bulk-send-selected').click();
  const results = page.getByTestId('bulk-results');
  await expect(results.getByRole('status')).toHaveText('Sent 2 of 2.');
  await expect(results.getByTestId('bulk-result').and(page.locator('[data-state="sent"]'))).toHaveCount(2);
  expect([statusOf('bulkfan0'), statusOf('bulkfan1')]).toEqual(['sent', 'sent']);
  await expect(page.getByTestId('comment-tick')).toHaveCount(2);

  // Approve all shown: a review first, with the count and the platform.
  await page.getByTestId('bulk-approve-all').click();
  const review = page.getByRole('dialog', { name: 'Send 2 replies?' });
  await expect(review).toContainText('2 replies on YouTube.');
  await expect(review.getByTestId('bulk-review').getByRole('listitem')).toHaveCount(2);
  await expect(review.getByTestId('bulk-review')).toContainText('A Shure SM7B.');
  await review.getByTestId('bulk-confirm').click();
  await expect(results.getByRole('status')).toHaveText('Sent 2 of 2.');
  expect([statusOf('bulkfan2'), statusOf('bulkfan3')]).toEqual(['sent', 'sent']);

  // No draft and spam were never sent.
  expect(statusOf('bulkfan4')).toBe('new');
  expect(statusOf('bulkfan5')).toBe('new');
  await expect(page.getByTestId('bulk-bar')).toHaveCount(0);
});
