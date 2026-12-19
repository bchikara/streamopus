import { test, expect } from './support/test';
import { API_URL, E2E, mongo, signIn } from './support/helpers';

/**
 * The workspace templates library (collab-templates): the host shares one of
 * their own setup templates from Setups > Templates, it appears as a card,
 * "Use" starts a new setup from it and opens the scene editor; a template
 * someone else shared with the workspace is removed by the host as owner
 * (inline "Remove for everyone?"), and the host's private template stays.
 */

const NAME = `E2E shared ${Date.now()}`;
const OTHER = `E2E teammate ${Date.now()}`;
const SCENE = { id: 's1', name: 'Main', layers: [{ id: 'g', type: 'grid', name: 'Grid', x: 0, y: 0, w: 100, h: 100, props: {} }] };

test('share a template, use it, and remove one as the owner', async ({ page }) => {
  const since = Date.now();
  try {
    await signIn(page);
    const auth = { Authorization: `Bearer ${await page.evaluate(() => localStorage.getItem('token'))}` };
    const made = await page.request.post(`${API_URL}/api/templates`, { headers: auth, data: { kind: 'setup', name: NAME, scenes: [SCENE] } });
    expect(made.status(), await made.text()).toBe(201);
    const privateId = ((await made.json()) as { template: { id: string } }).template.id;
    // A teammate's template already shared with this workspace (written directly: the test has one account).
    const ws = mongo(`const u=db.users.findOne({email:"${E2E.email}"}); const w=u.currentWorkspaceId||db.workspaces.findOne({personalOf:u._id})._id; print(w.toString())`);
    mongo(`db.templates.insertOne({userId:ObjectId(),kind:"scene",name:"${OTHER}",scenes:[${JSON.stringify(SCENE)}],workspaceId:ObjectId("${ws}"),createdAt:new Date(),updatedAt:new Date()})`);

    await page.goto('/dashboard/setups');
    await page.getByRole('main').getByRole('link', { name: 'Templates', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Templates' })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('shared-template').filter({ hasText: OTHER })).toBeVisible();

    await page.getByRole('button', { name: 'Share a template' }).click();
    await page.getByRole('menu', { name: 'Your templates' }).getByRole('menuitem', { name: new RegExp(NAME) }).click();
    await expect(page.getByText(`Shared “${NAME}” with`)).toBeVisible();
    const card = page.getByTestId('shared-template').filter({ hasText: NAME });
    await expect(card).toContainText('Shared by you');
    expect(mongo(`print(db.templates.countDocuments({name:"${NAME}",workspaceId:ObjectId("${ws}")}))`)).toBe('1');

    // Owner removes the teammate's template; the private copy of the host's is untouched by any of this.
    const theirs = page.getByTestId('shared-template').filter({ hasText: OTHER });
    await theirs.getByRole('button', { name: `Remove ${OTHER}` }).click();
    await theirs.getByRole('group', { name: 'Remove for everyone?' }).getByRole('button', { name: 'Remove' }).click();
    await expect(theirs).toHaveCount(0);
    expect(mongo(`print(db.templates.countDocuments({name:"${OTHER}"}))`)).toBe('0');
    expect(mongo(`print(db.templates.countDocuments({_id:ObjectId("${privateId}")}))`)).toBe('1');

    // Use: a new setup from the shared template, opened in the scene editor.
    await card.getByRole('button', { name: `Use ${NAME}` }).click();
    await page.waitForURL(/\/dashboard\/setups\/[0-9a-f]{24}\/scenes/, { timeout: 60_000 });
    await expect(page.getByRole('region', { name: 'Sources' })).toBeVisible({ timeout: 60_000 });
  } finally {
    mongo(`db.templates.deleteMany({name:{$in:["${NAME}","${OTHER}"]}})`);
    mongo(`const u=db.users.findOne({email:"${E2E.email}"}); db.setups.deleteMany({userId:u._id,createdAt:{$gt:new Date(${since})}})`);
  }
});
