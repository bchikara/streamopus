import { test, expect } from './support/test';
import { E2E, mongo, signIn } from './support/helpers';

/**
 * Settings > Revenue over time and per product (tracker ana-revenue-reports,
 * remainder). Seeds payments straight into the stack's database (no Stripe
 * needed: the report reads Cue's own rows), then checks:
 *  1. the US dollar chart: the four-source legend, a bar for the ticket's
 *     month whose tooltip names the source and amount, the same numbers in
 *     the "Month by month" table, and a refund-heavy month drawn below zero;
 *  2. the per-product table: units, gross, refunds and net per product;
 *  3. euros are their own report: picking EUR shows the euro chart, never
 *     converted, and an empty product table that says so.
 * Run on an isolated stack (it deletes the e2e host's money rows).
 */

const DAY = 86_400_000;
const hostId = (): string => mongo(`print(db.users.findOne({email:"${E2E.email}"})._id.toString())`);
const monthOf = (t: number): string => new Date(t).toISOString().slice(0, 7);
const clean = 'db.products.deleteMany({}); db.purchases.deleteMany({}); db.memberpayments.deleteMany({}); db.tips.deleteMany({}); db.registrants.deleteMany({email:/@revenue.test$/})';

test.describe.configure({ mode: 'serial' });

test('revenue: net by month stacked by source, per product, one currency at a time', async ({ page: host }) => {
  test.setTimeout(180_000);
  await signIn(host);
  const uid = hostId();
  const now = Date.now();
  mongo(clean);
  const ticketAt = now - DAY;
  const refundMonthAt = now - 95 * DAY;
  // A ticket (25.00, fee 1.25), two sales of the preset pack (one refunded), one replay sale, and a tip
  // paid and refunded in a month of its own (net below zero there), all in USD; one membership payment in EUR.
  mongo(`db.registrants.insertOne({webinarId:ObjectId(),sessionId:ObjectId("${E2E.sessionId}"),userId:ObjectId("${uid}"),email:"chart@revenue.test",name:"T",payment:{status:"paid",mode:"live",accountId:"acct_x",checkoutSessionId:"cs_chart_${now}",amount:2500,fee:125,currency:"usd",paidAt:new Date(${ticketAt}),expiresAt:new Date()}})`);
  const pack = mongo(`print(db.products.insertOne({userId:ObjectId("${uid}"),title:"Preset pack",kind:"file",price:1200,currency:"usd",publicId:"chart-pack-${now}",createdAt:new Date()}).insertedId.toString())`);
  const replay = mongo(`print(db.products.insertOne({userId:ObjectId("${uid}"),title:"Launch replay",kind:"video",price:300,currency:"usd",publicId:"chart-replay-${now}",createdAt:new Date()}).insertedId.toString())`);
  const buy = (product: string, n: string, amount: number, fee: number, extra = '') => mongo(`db.purchases.insertOne({userId:ObjectId("${uid}"),productId:ObjectId("${product}"),email:"b${n}@revenue.test",accountId:"acct_x",checkoutSessionId:"cs_buy_${n}_${now}",keyHash:"chart-key-${n}-${now}",amount:${amount},fee:${fee},currency:"usd",status:"paid",paidAt:new Date(${now - 2 * DAY}),expiresAt:new Date()${extra}})`);
  buy(pack, '1', 1200, 60);
  buy(pack, '2', 1200, 60, `,status:"refunded",endedAt:new Date(${now - DAY})`);
  buy(replay, '3', 300, 15);
  mongo(`db.tips.insertOne({userId:ObjectId("${uid}"),accountId:"acct_x",checkoutSessionId:"cs_tipneg_${now}",status:"refunded",amount:4000,fee:200,currency:"usd",name:"Lee",message:"",source:{kind:"page",sessionId:null},expiresAt:new Date(),paidAt:new Date(${refundMonthAt - 40 * DAY}),endedAt:new Date(${refundMonthAt})})`);
  mongo(`db.memberpayments.insertOne({userId:ObjectId("${uid}"),membershipId:ObjectId(),invoiceId:"in_chart_${now}",amount:800,fee:40,currency:"eur",paidAt:new Date(${now - 3 * DAY})})`);

  await host.goto('/dashboard/settings?s=revenue');
  await host.getByRole('radio', { name: '12 months' }).click();
  // Currencies are listed in order (EUR first); each is its own report.
  await host.getByRole('radio', { name: 'USD' }).click();
  const usd = host.locator('[data-revenue-chart="usd"]');
  await expect(usd).toBeVisible();
  await expect(usd.locator('[data-revenue-legend]')).toContainText('Tickets and replays');
  await expect(usd.locator('[data-revenue-legend]')).toContainText('Memberships');
  const month = usd.locator(`[data-revenue-month="${monthOf(ticketAt)}"]`);
  await expect(month.locator('[data-revenue-segment="tickets"]')).toBeVisible();
  await month.hover();
  await expect(month.locator('[data-revenue-tip]')).toContainText('Tickets and replays');
  await expect(month.locator('[data-revenue-tip]')).toContainText('$23.75');
  // The refunded tip: net -40 + 2 fee returned = -38.00 in the month it went back, drawn under the zero line.
  const refundMonth = usd.locator(`[data-revenue-month="${monthOf(refundMonthAt)}"]`);
  await expect(refundMonth).toHaveAttribute('aria-label', /-\$38\.00 net/);
  await usd.getByText('Month by month').click();
  await expect(usd.locator('[data-revenue-month-table]')).toContainText('$23.75');

  const packRow = host.locator(`[data-revenue-row="${pack}"]`);
  await expect(packRow).toContainText('Preset pack');
  // Units 2, gross 24.00, refunds 12.00, net 24.00 - 12.00 - 0.60 = 11.40.
  await expect(packRow.locator('td').nth(1)).toHaveText('2');
  await expect(packRow).toContainText('$24.00');
  await expect(packRow).toContainText('$12.00');
  await expect(packRow).toContainText('$11.40');
  await expect(host.locator(`[data-revenue-row="${replay}"]`)).toContainText('$2.85');

  await host.getByRole('radio', { name: 'EUR' }).click();
  const eur = host.locator('[data-revenue-chart="eur"]');
  await expect(eur).toBeVisible();
  await expect(usd).toHaveCount(0);
  await expect(eur.locator(`[data-revenue-month="${monthOf(now - 3 * DAY)}"] [data-revenue-segment="memberships"]`)).toBeVisible();
  await expect(host.locator('[data-revenue-empty-table]')).toContainText('No products or pay-per-view sold in EUR');
  mongo(clean);
});
