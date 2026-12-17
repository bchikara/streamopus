import { test, expect, type Page } from './support/test';
import { E2E_PRODUCER, E2E_PRODUCER_HASH, mongo, newPerson } from './support/helpers';

/**
 * SAML sign-in and SCIM provisioning end to end (adv-sso), against a stack
 * whose API runs with SSO_FAKE_IDP=1 and SSO_FAKE_DNS=1 (never in production):
 * - the owner picks SAML 2.0 in Settings > Single sign-on, adds the fake SAML
 *   IdP by its metadata URL, runs the test sign-in (the fake IdP's page posts
 *   the signed response to the ACS), verifies the domain and turns SSO on; a
 *   new person signs in with "Sign in with SSO" through the fake IdP and lands
 *   in the workspace with the default role;
 * - the owner makes the SCIM token (shown once); a person is created over
 *   SCIM, signs in through SAML, is deactivated over SCIM: out of the
 *   workspace, signed out (refresh and access refused), and refused at the
 *   next SAML sign-in.
 * Accounts end in @saml-e2e-<run>.dev and are deleted at the end.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const RUN = Date.now().toString(36);
const DOMAIN = `saml-e2e-${RUN}.dev`;
const OWNER = `owner@${DOMAIN}`;
let wsId = '';

function makeUser(email: string, name: string): string {
  return mongo(`print(db.users.insertOne({name:"${name}",email:"${email}",password:"${E2E_PRODUCER_HASH}",provider:"local",emailVerified:true,tokenVersion:0,plan:"free",createdAt:new Date(),updatedAt:new Date()}).insertedId.toString())`);
}

async function signInAs(page: Page, email: string): Promise<void> {
  await page.goto('/signin');
  await page.getByPlaceholder('you@example.com').fill(email);
  await page.getByPlaceholder('Enter your password').fill(E2E_PRODUCER.password);
  await page.getByPlaceholder('Enter your password').press('Enter');
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 60_000 });
}

async function ssoSignIn(page: Page, email: string): Promise<void> {
  // The fake IdP signs in whoever it is told to next (a real IdP asks the person).
  expect((await page.request.post(`${API}/api/dev/fake-saml/next`, { data: { email } })).ok()).toBe(true);
  await page.goto('/signin');
  await page.getByTestId('signin-sso').click();
  await page.getByTestId('sso-email').fill(email);
  await page.getByTestId('sso-continue').click();
}

const memberRole = (email: string): string => mongo(`const u = db.users.findOne({email:"${email}"}); const w = db.workspaces.findOne({_id:ObjectId("${wsId}")}); const m = u && w.members.find((x) => String(x.userId) === String(u._id)); print(m ? m.role : "none")`);

test.beforeAll(() => {
  const owner = makeUser(OWNER, 'Sam Owner');
  wsId = mongo(`print(db.workspaces.insertOne({name:"Saml ${RUN}",ownerId:ObjectId("${owner}"),members:[{userId:ObjectId("${owner}"),role:"owner",joinedAt:new Date()}],settings:{},createdAt:new Date(),updatedAt:new Date()}).insertedId.toString())`);
  mongo(`db.users.updateOne({_id:ObjectId("${owner}")},{$set:{currentWorkspaceId:ObjectId("${wsId}")}})`);
});

test.afterAll(() => {
  const re = `/@${DOMAIN.replace(/\./g, '\\.')}$/`;
  mongo(`const ids = db.users.find({email:${re}}).toArray().map((u) => u._id); const ws = ObjectId("${wsId}");
    db.activities.deleteMany({workspaceId:ws}); db.ssoconnections.deleteMany({workspaceId:ws}); db.ssodomains.deleteMany({workspaceId:ws}); db.ssoidentities.deleteMany({workspaceId:ws}); db.ssoattempts.deleteMany({workspaceId:ws});
    db.scimtokens.deleteMany({workspaceId:ws}); db.scimusers.deleteMany({workspaceId:ws});
    db.workspaces.deleteMany({$or:[{_id:ws},{ownerId:{$in:ids}}]}); db.refreshtokens.deleteMany({userId:{$in:ids}}); db.signinevents.deleteMany({userId:{$in:ids}}); db.users.deleteMany({_id:{$in:ids}})`);
});

async function setUpSaml(page: Page): Promise<void> {
  await page.goto('/dashboard/settings?s=sso');
  await expect(page.getByTestId('sso-settings')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('sso-protocol-saml').click();
  await expect(page.getByTestId('saml-acs-url')).toContainText(`/api/auth/sso/saml/${wsId}/acs`);
  await page.getByTestId('saml-source-url').click();
  await page.getByTestId('saml-metadata-url').fill('https://fake-saml.cue.test/metadata');
  await page.getByTestId('saml-save').click();
  await expect(page.getByTestId('saml-certs')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('sso-test').click();
  await page.waitForURL(/s=sso&tested=1/, { timeout: 60_000 });
  await expect(page.getByText(/^Worked on /)).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('sso-domain-input').fill(DOMAIN);
  await page.getByTestId('sso-add-domain').click();
  const value = await page.getByTestId('sso-txt-value').innerText();
  expect((await page.request.post(`${API}/api/dev/fake-dns`, { data: { name: `_cue-verification.${DOMAIN}`, value } })).ok()).toBe(true);
  await page.getByTestId('sso-verify').click();
  await expect(page.locator(`[data-domain="${DOMAIN}"]`)).toContainText('Verified');
  await page.getByRole('switch', { name: 'Single sign-on' }).click();
  await expect(page.getByRole('switch', { name: 'Single sign-on' })).toHaveAttribute('aria-checked', 'true');
}

test('SAML: the owner connects the fake IdP; a new person signs in and lands in the workspace', async ({ browser }) => {
  const owner = await newPerson(browser);
  await signInAs(owner.page, OWNER);
  await setUpSaml(owner.page);
  await owner.ctx.close();

  const newbie = await newPerson(browser);
  await ssoSignIn(newbie.page, `newbie@${DOMAIN}`);
  await newbie.page.waitForURL(/\/dashboard/, { timeout: 90_000 });
  expect(memberRole(`newbie@${DOMAIN}`)).toBe('viewer');
  expect(mongo(`print(String(db.users.findOne({email:"newbie@${DOMAIN}"}).currentWorkspaceId))`)).toBe(wsId);
  await newbie.ctx.close();
});

test('SCIM: create a person, then deactivate them: removed, signed out, refused', async ({ browser }) => {
  const owner = await newPerson(browser);
  await signInAs(owner.page, OWNER);
  await owner.page.goto('/dashboard/settings?s=sso');
  await owner.page.getByTestId('scim-make-token').click();
  const secret = (await owner.page.getByTestId('scim-secret').innerText()).trim();
  expect(secret).toMatch(/^cue_scim_/);
  const base = (await owner.page.getByTestId('scim-base-url').innerText()).trim();
  const auth = { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/scim+json' };
  const made = await owner.page.request.post(`${base}/Users`, { headers: auth, data: { schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'], userName: `sam@${DOMAIN}`, name: { givenName: 'Sam', familyName: 'Lee' }, active: true } });
  expect(made.status()).toBe(201);
  const id = String(((await made.json()) as { id?: string }).id);
  expect(memberRole(`sam@${DOMAIN}`)).toBe('viewer');
  await owner.ctx.close();

  const sam = await newPerson(browser);
  await ssoSignIn(sam.page, `sam@${DOMAIN}`);
  await sam.page.waitForURL(/\/dashboard/, { timeout: 90_000 });
  const access = await sam.page.evaluate(() => localStorage.getItem('token'));
  const off = await sam.page.request.patch(`${base}/Users/${id}`, { headers: auth, data: { schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'], Operations: [{ op: 'Replace', path: 'active', value: 'False' }] } });
  expect(off.status()).toBe(200);
  expect(memberRole(`sam@${DOMAIN}`)).toBe('none');
  expect(mongo(`print(db.refreshtokens.countDocuments({userId:db.users.findOne({email:"sam@${DOMAIN}"})._id}))`)).toBe('0');
  expect((await sam.page.request.get(`${API}/api/auth/me`, { headers: { Authorization: `Bearer ${access}` } })).status()).toBe(401);
  await sam.ctx.close();

  const again = await newPerson(browser);
  await ssoSignIn(again.page, `sam@${DOMAIN}`);
  await expect(again.page.getByText('Your organization turned off this account.')).toBeVisible({ timeout: 60_000 });
  await again.ctx.close();
});
