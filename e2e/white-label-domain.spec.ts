import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { API_URL, E2E, mongo, signIn } from './support/helpers';
import { api } from './support/editor';

/**
 * White label and custom domains (adv-white-label, adv-cdn-custom), against a
 * stack whose API runs with SSO_FAKE_DNS=1, CUSTOM_DOMAIN_TARGET set and
 * EMAIL_MODE=outbox, and whose web app has NEXT_PUBLIC_APP_HOSTS set:
 * - with white label on (Settings > White label and domain), a viewer's
 *   registration email and watch page show no Cue branding: no badge, no
 *   "Cue" in the page, the tab title or the email, the workspace's sender name;
 * - a domain added in Settings and verified through the fake DNS serves the
 *   workspace's public page on that Host (API and web app) with no cookies
 *   either way; sign-in is not served there; an unknown Host is refused; the
 *   TLS ask endpoint answers only for the verified domain; removing the
 *   domain stops it at once.
 * The test host is put on Business for the run and back to its plan after.
 */

const SESSION = E2E.sessionId;
const RUN = Date.now().toString(36);
const HOST = `live.wl-e2e-${RUN}.com`;
const WEB = process.env.E2E_BASE_URL ?? 'https://localhost:3000';
const OUTBOX = process.env.E2E_OUTBOX_DIR ?? path.resolve(__dirname, '../backend/.outbox');
let planBefore = 'free';
let publicId = '';

interface Raw { status: number; headers: Record<string, string | string[] | undefined>; body: string }

/** A request with any Host header (browsers cannot set one), the dev certificate accepted. */
function raw(base: string, p: string, host: string, cookie?: string): Promise<Raw> {
  const u = new URL(p, base);
  return new Promise((resolve, reject) => {
    const req = https.request({ hostname: u.hostname, port: u.port, path: `${u.pathname}${u.search}`, method: 'GET', rejectUnauthorized: false, headers: { Host: host, ...(cookie ? { Cookie: cookie } : {}) } }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (c: Buffer) => parts.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}

function mailTo(email: string): { html: string; text: string; fromName?: string } | null {
  if (!fs.existsSync(OUTBOX)) return null;
  const all = fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json')).map((f) => path.join(OUTBOX, f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  for (const f of all) {
    const m = JSON.parse(fs.readFileSync(f, 'utf8')) as { to: string; html: string; text: string; fromName?: string };
    if (m.to === email) return m;
  }
  return null;
}

/** Runs a settings action; when Cue asks to confirm it is you, gives the password. */
async function withSudo(page: Page, click: () => Promise<void>): Promise<void> {
  await click();
  const pw = page.getByTestId('sudo-password');
  if (await pw.isVisible({ timeout: 3000 }).catch(() => false)) {
    await pw.locator('input[type="password"]').fill(E2E.password);
    await pw.getByRole('button', { name: 'Confirm' }).click();
  }
}

async function register(page: Page, email: string): Promise<string> {
  const r = await page.evaluate(async ([base, id, mail]) => {
    const res = await fetch(`${base}/api/webinars/public/${id}/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Vera Viewer', email: mail, consent: true }) });
    return { status: res.status, body: await res.json() as { watchUrl?: string } };
  }, [API_URL, publicId, email] as const);
  expect(r.status).toBe(201);
  return String(r.body.watchUrl);
}

test.beforeAll(() => {
  planBefore = mongo(`print(db.users.findOne({email:"${E2E.email}"}).plan || "free")`) || 'free';
  mongo(`db.users.updateOne({email:"${E2E.email}"},{$set:{plan:"business"}})`);
});

test.afterAll(() => {
  mongo(`const u = db.users.findOne({email:"${E2E.email}"}); db.users.updateOne({_id:u._id},{$set:{plan:"${planBefore}"}});
    db.workspaces.updateMany({ownerId:u._id},{$unset:{"settings.whiteLabel":1}}); db.customdomains.deleteMany({host:"${HOST}"});
    db.registrants.deleteMany({sessionId:ObjectId("${SESSION}")}); db.webinars.deleteMany({sessionId:ObjectId("${SESSION}")})`);
});

test.beforeEach(async ({ page }) => {
  mongo(`db.registrants.deleteMany({sessionId:ObjectId("${SESSION}")}); db.webinars.deleteMany({sessionId:ObjectId("${SESSION}")})`);
  const start = new Date(Date.now() + 3 * 86_400_000);
  mongo(`db.sessions.updateOne({_id:ObjectId("${SESSION}")},{$set:{status:"scheduled",date:new Date("${start.toISOString().slice(0, 10)}"),startTime:"10:00",endTime:"11:00",timezone:"UTC"},$unset:{endedAt:1,startedAt:1}})`);
  await signIn(page);
  await api(page, 'PUT', `/api/webinars/session/${SESSION}`, {});
  publicId = mongo(`print(db.webinars.findOne({sessionId:ObjectId("${SESSION}")}).publicId)`);
});

test('white label: the watch page and the email carry no Cue branding', async ({ page, browser }) => {
  await page.goto('/dashboard/settings?s=white-label');
  const settings = page.getByTestId('white-label-settings');
  await expect(settings).toBeVisible({ timeout: 60_000 });
  const sw = settings.getByRole('switch', { name: 'Remove Cue branding' });
  if ((await sw.getAttribute('aria-checked')) !== 'true') await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await settings.getByTestId('white-label-sender').fill('Acme Live');
  await settings.getByRole('button', { name: 'Save' }).click();
  await expect(settings.getByRole('button', { name: 'Save' })).toBeHidden();

  const email = `vera-${RUN}@viewer.dev`;
  const watchUrl = await register(page, email);
  await expect.poll(() => mailTo(email) !== null, { timeout: 30_000 }).toBe(true);
  const mail = mailTo(email)!;
  expect(mail.fromName).toBe('Acme Live');
  expect(mail.html).not.toMatch(/>Cue</);
  expect(mail.text).not.toMatch(/\bCue\b/);

  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, ignoreHTTPSErrors: true });
  const viewer = await ctx.newPage();
  await viewer.goto(new URL(new URL(watchUrl).pathname, WEB).toString());
  await expect(viewer.getByText('You are registered, Vera Viewer', { exact: false })).toBeVisible({ timeout: 60_000 });
  await expect(viewer.getByTestId('made-with-cue')).toHaveCount(0);
  await expect.poll(() => viewer.title()).not.toMatch(/\bCue\b/);
  expect(await viewer.locator('body').innerText()).not.toMatch(/\bCue\b/);
  await ctx.close();
});

test('custom domain: verified by DNS, served without cookies, refused once removed', async ({ page }) => {
  await page.goto('/dashboard/settings?s=white-label');
  const settings = page.getByTestId('white-label-settings');
  await expect(settings).toBeVisible({ timeout: 60_000 });
  await settings.getByTestId('custom-domain-input').fill(HOST);
  await withSudo(page, () => settings.getByTestId('custom-domain-add').click());
  const row = settings.locator(`[data-testid="custom-domain"][data-host="${HOST}"]`);
  await expect(row).toBeVisible();
  await expect(row.getByTestId('custom-domain-status')).toHaveText('Waiting for DNS');
  expect((await raw(API_URL, `/api/webinars/public/${publicId}`, HOST)).status).toBe(421);

  const txt = await row.getByTestId('domain-txt-value').innerText();
  const cname = await row.getByTestId('domain-cname-value').innerText();
  await api(page, 'POST', '/api/dev/fake-dns', { name: `_cue-verification.${HOST}`, value: txt });
  await api(page, 'POST', '/api/dev/fake-dns', { type: 'CNAME', name: HOST, value: cname });
  await withSudo(page, () => row.getByTestId('custom-domain-verify').click());
  await expect(row.getByTestId('custom-domain-status')).toHaveText('Live');

  // The API on that Host: the workspace's page, no cookie in or out; sign-in is not there.
  const pageApi = await raw(API_URL, `/api/webinars/public/${publicId}`, HOST, 'accessToken=stolen; refreshToken=stolen');
  expect(pageApi.status).toBe(200);
  expect(pageApi.headers['set-cookie']).toBeUndefined();
  expect((JSON.parse(pageApi.body) as { page: { badge: { show: boolean } } }).page.badge.show).toBe(false);
  expect((await raw(API_URL, '/api/auth/me', HOST, 'accessToken=stolen')).status).toBe(404);
  expect((await raw(API_URL, `/api/webinars/public/${publicId}`, `nobody-${RUN}.example-unknown.com`)).status).toBe(421);
  // The web app on that Host: the registration page, nothing else.
  const web = await raw(WEB, `/register/${publicId}`, HOST);
  expect(web.status).toBe(200);
  expect(web.headers['set-cookie']).toBeUndefined();
  expect((await raw(WEB, '/signin', HOST)).status).toBe(404);
  expect((await raw(WEB, '/dashboard', HOST)).status).toBe(404);
  expect((await raw(WEB, `/register/${publicId}`, `nobody-${RUN}.example-unknown.com`)).status).toBe(421);
  // Links in emails use the verified domain.
  expect(await register(page, `dom-${RUN}@viewer.dev`)).toMatch(new RegExp(`^https://${HOST.replace(/\./g, '\\.')}/watch/`));
  // TLS: the ask endpoint answers only for the verified domain.
  expect((await raw(API_URL, `/api/custom-domains/tls-ask?domain=${HOST}`, new URL(API_URL).host)).status).toBe(200);
  expect((await raw(API_URL, `/api/custom-domains/tls-ask?domain=other-${RUN}.example-unknown.com`, new URL(API_URL).host)).status).toBe(404);

  await withSudo(page, () => row.getByTestId('custom-domain-remove').click());
  await expect(row).toHaveCount(0);
  expect((await raw(API_URL, `/api/custom-domains/tls-ask?domain=${HOST}`, new URL(API_URL).host)).status).toBe(404);
  expect((await raw(API_URL, `/api/webinars/public/${publicId}`, HOST)).status).toBe(421);
});
