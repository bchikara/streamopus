import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test, expect, type Page } from './support/test';
import { E2E, mongo, newPerson, signIn } from './support/helpers';

/**
 * Products, pay-per-view and revenue (trackers mon-digital-products-ppv,
 * ana-revenue-reports) against the fake Stripe Connect (backend
 * PAYMENTS_STUB=1, never in production; EMAIL_MODE=outbox) and MinIO:
 *  1. the creator sells an export as pay-per-view; a buyer pays, watches
 *     it, the creator refunds, and the buyer's access ends;
 *  2. the creator uploads a file with 2 downloads per buyer; a buyer pays,
 *     downloads it through the signed link (same bytes), and the third
 *     download is refused;
 *  3. Settings > Revenue totals match the seeded payments and the CSV
 *     downloads with every row.
 * Needs R2_* (the MinIO of the stack) in the environment for the stored
 * video. Run on an isolated stack.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const CLIP = path.join(__dirname, 'fixtures/short-clip.mp4');

async function api(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const token = localStorage.getItem('token');
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  }, { api: API, method, url, body });
}

const hostId = (): string => mongo(`print(db.users.findOne({email:"${E2E.email}"})._id.toString())`);

async function readyToSell(page: Page): Promise<void> {
  await signIn(page);
  mongo('db.products.deleteMany({}); db.purchases.deleteMany({}); db.memberpayments.deleteMany({}); db.tips.deleteMany({}); db.registrants.deleteMany({email:/@revenue.test$/})');
  const on = await api(page, 'POST', '/api/payouts/onboarding', { country: 'US' });
  test.skip(on.status === 503, 'payments not set up on this backend (start it with PAYMENTS_STUB=1)');
  expect(on.status).toBe(200);
}

/** A buyer (no Cue account) pays on the product page and lands on their own purchase page. */
async function buyerPays(buyer: Page, url: string, email: string): Promise<void> {
  await buyer.goto(url);
  await expect(buyer.locator('[data-product-price]')).toBeVisible();
  await buyer.getByLabel('Email', { exact: true }).fill(email);
  await buyer.locator('[data-buy-button]').click();
  await buyer.waitForURL(/\/buy\/[A-Za-z0-9_-]{32}$/, { timeout: 60_000 });
  await expect(buyer.locator('[data-purchase-status]')).toHaveText('Paid', { timeout: 30_000 });
}

test.describe.configure({ mode: 'serial' });

test('pay-per-view: buy a replay, watch it, refund, access ends', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  await readyToSell(host);
  const key = `uploads/e2e-ppv/${Date.now()}.mp4`;
  execFileSync('node', [path.join(__dirname, 'support/s3-object.cjs'), 'putfile', key, CLIP], { env: process.env });
  mongo(`db.exports.insertOne({userId:ObjectId("${hostId()}"),name:"E2E launch cut",status:"ready",format:"mp4",files:[{key:"${key}",name:"launch.mp4",sizeBytes:1,contentType:"video/mp4"}],createdAt:new Date(),updatedAt:new Date()})`);

  await host.goto('/dashboard/settings?s=products');
  await host.locator('[data-new-product]').click();
  await host.getByRole('radio', { name: 'A replay or export to watch' }).click();
  await host.locator('[data-source-pick]').selectOption({ label: 'Export: E2E launch cut' });
  await host.getByLabel('Title').fill('Launch day, full cut');
  await host.getByLabel('Price').fill('8.00');
  await host.getByRole('button', { name: 'Put on sale' }).click();
  const row = host.locator('[data-product-row="Launch day, full cut"]');
  await expect(row).toContainText('$8.00');
  const pageUrl = mongo('print(db.products.findOne({title:"Launch day, full cut"}).publicId)');

  const { ctx, page: buyer } = await newPerson(browser);
  try {
    await buyerPays(buyer, `/p/${pageUrl}`, 'ppv@buyer.test');
    await buyer.locator('[data-watch]').click();
    const video = buyer.locator('[data-player]');
    await expect(video).toBeVisible();
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 30_000 }).toBeGreaterThan(0);
    const buyerKey = new URL(buyer.url()).pathname.split('/').pop() ?? '';

    await host.goto('/dashboard/settings?s=products');
    const sale = host.locator('[data-sale-row="ppv@buyer.test"]');
    await sale.getByRole('button', { name: 'Refund' }).click();
    await sale.getByRole('button', { name: /Refund \$8\.00 and end access/ }).click();
    await expect(sale).toContainText('Refunded', { timeout: 30_000 });

    await buyer.reload();
    await expect(buyer.locator('[data-purchase-line]')).toContainText('refunded');
    await expect(buyer.locator('[data-watch]')).toHaveCount(0);
    const again = await api(buyer, 'POST', `/api/money/purchase/${buyerKey}/watch`);
    expect(again.status).toBe(403);
  } finally { await ctx.close(); }
});

test('digital product: buy, download through the signed link, cap enforced', async ({ page: host, browser }) => {
  test.setTimeout(300_000);
  await readyToSell(host);
  const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'cue-e2e-product-'));
  const file = path.join(tmp, 'guide.pdf');
  const bytes = Buffer.from(`%PDF-1.4\n% Cue e2e guide ${Date.now()}\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n`);
  fs.writeFileSync(file, bytes);

  await host.goto('/dashboard/settings?s=products');
  await host.locator('[data-new-product]').click();
  await host.locator('[data-product-file]').setInputFiles(file);
  await host.getByLabel('Title').fill('Creator guide');
  await host.getByLabel('Price').fill('12.00');
  await host.getByLabel('Downloads per buyer').fill('2');
  await host.getByRole('button', { name: 'Put on sale' }).click();
  await expect(host.locator('[data-product-row="Creator guide"]')).toContainText('PDF', { timeout: 60_000 });
  const publicId = mongo('print(db.products.findOne({title:"Creator guide"}).publicId)');
  expect(mongo('print(db.products.findOne({title:"Creator guide"}).file.key)')).toMatch(/^money\/products\//);

  const { ctx, page: buyer } = await newPerson(browser);
  try {
    await buyerPays(buyer, `/p/${publicId}`, 'file@buyer.test');
    await expect(buyer.locator('[data-downloads-left]')).toHaveText('2 of 2 downloads left.');
    const [dl] = await Promise.all([buyer.waitForEvent('download'), buyer.locator('[data-download]').click()]);
    const saved = path.join(tmp, 'got.pdf');
    await dl.saveAs(saved);
    expect(fs.readFileSync(saved).equals(bytes)).toBe(true);
    expect(dl.suggestedFilename()).toBe('Creator guide.pdf');
    await expect(buyer.locator('[data-downloads-left]')).toHaveText('1 of 2 downloads left.');
    await Promise.all([buyer.waitForEvent('download'), buyer.locator('[data-download]').click()]);
    await expect(buyer.locator('[data-downloads-left]')).toHaveText('0 of 2 downloads left.');
    await expect(buyer.locator('[data-download]')).toBeDisabled();
    const buyerKey = new URL(buyer.url()).pathname.split('/').pop() ?? '';
    const third = await api(buyer, 'POST', `/api/money/purchase/${buyerKey}/download`);
    expect(third.status).toBe(429);
    expect(mongo('print(db.purchases.findOne({email:"file@buyer.test"}).downloads)')).toBe('2');
  } finally { await ctx.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('revenue: totals match the seeded payments and the CSV downloads', async ({ page: host }) => {
  test.setTimeout(180_000);
  await signIn(host);
  const uid = hostId();
  const now = Date.now();
  // Two refunds-free purchases remain from the specs above when run in order; start clean for exact numbers.
  mongo('db.products.deleteMany({}); db.purchases.deleteMany({}); db.memberpayments.deleteMany({}); db.tips.deleteMany({}); db.registrants.deleteMany({"payment.status":{$exists:true}})');
  mongo(`db.registrants.insertOne({webinarId:ObjectId(),sessionId:ObjectId("${E2E.sessionId}"),userId:ObjectId("${uid}"),email:"t@revenue.test",name:"T",payment:{status:"paid",mode:"live",accountId:"acct_x",checkoutSessionId:"cs_rev_${now}",amount:2500,fee:125,currency:"usd",paidAt:new Date(${now} - 86400000),expiresAt:new Date()}})`);
  mongo(`db.tips.insertOne({userId:ObjectId("${uid}"),accountId:"acct_x",checkoutSessionId:"cs_tip_${now}",status:"paid",amount:500,fee:25,currency:"usd",name:"Sam",message:"",source:{kind:"page",sessionId:null},expiresAt:new Date(),paidAt:new Date(${now} - 3600000)})`);
  mongo(`db.tips.insertOne({userId:ObjectId("${uid}"),accountId:"acct_x",checkoutSessionId:"cs_tip2_${now}",status:"refunded",amount:1000,fee:50,currency:"usd",name:"Lee",message:"",source:{kind:"page",sessionId:null},expiresAt:new Date(),paidAt:new Date(${now} - 7200000),endedAt:new Date(${now} - 3600000)})`);

  await host.goto('/dashboard/settings?s=revenue');
  const totals = host.locator('[data-revenue-totals]');
  // Gross 25 + 5 + 10 = 40; refunds 10; fee 1.25 + 0.25 (0.50 returned) = 1.50; net 40 - 10 - 1.50 = 28.50.
  await expect(totals).toContainText('$40.00');
  await expect(totals).toContainText('$10.00');
  await expect(totals).toContainText('$1.50');
  await expect(totals).toContainText('$28.50');
  await expect(host.locator('[data-revenue-row="tickets"]')).toContainText('$25.00');
  await expect(host.locator('[data-revenue-row="tips"]')).toContainText('$4.75');

  const [dl] = await Promise.all([host.waitForEvent('download'), host.locator('[data-revenue-csv]').click()]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  const lines = csv.trim().split(/\r\n/);
  expect(lines[0]).toContain('"Date (UTC)"');
  expect(lines.length).toBe(1 + 3 + 1);
  expect(csv).toContain('"tickets"');
  expect(csv).toContain('25.00');
  expect(csv).toContain('"refund"');
  mongo('db.tips.deleteMany({}); db.registrants.deleteMany({email:/@revenue.test$/})');
});

test('sponsor deal: tracked with its due date, marked paid', async ({ page: host }) => {
  test.setTimeout(120_000);
  await signIn(host);
  mongo('db.sponsordeals.deleteMany({})');
  await host.goto('/dashboard/settings?s=sponsors');
  await expect(host.locator('[data-deals-empty]')).toBeVisible();
  await host.locator('[data-new-deal]').click();
  await host.getByLabel('Brand').fill('Acme Mics');
  await host.getByLabel('Due date').fill('2020-01-15');
  await host.getByLabel('Fee', { exact: true }).fill('1500');
  await host.getByLabel('Sponsor link').fill('https://acme.test/cue');
  await host.getByRole('button', { name: 'Save deal' }).click();
  const row = host.locator('[data-deal-row="Acme Mics"]');
  await expect(row.locator('[data-deal-state]')).toHaveText('Overdue');
  await row.locator('[data-deal-paid]').click();
  await expect(row.locator('[data-deal-state]')).toHaveText('Paid');
  expect(mongo('print(db.sponsordeals.findOne({brand:"Acme Mics"}).amount)')).toBe('150000');
  mongo('db.sponsordeals.deleteMany({})');
});
