import fs from 'node:fs';
import { test, expect, type Page } from './support/test';
import { SIGNED_OUT, mongo, signIn } from './support/helpers';

/**
 * Branded webinar pages, custom forms and CRM sync (tracker web-branded-pages-crm).
 *
 * The backend MUST run with EMAIL_MODE=outbox and CRM_STUB=1 (the in-process
 * fake HubSpot/Salesforce/Mailchimp, never in production); beforeAll stops
 * otherwise. Every address is on example.test.
 *
 * Covers: a brand kit with a logo and accent on a webinar with a custom page
 * address; the public page in the brand's colours and logo, with speakers,
 * agenda and the custom thank-you; a custom form with required fields is
 * refused when incomplete and accepted when complete; the answers appear in
 * the registrant CSV and the attendee analytics CSV; HubSpot (stub) is
 * connected by OAuth from the webinar page, receives the contact with the
 * mapped answer, then the attended update with live minutes after the show;
 * a failing sync shows the alert on the webinar page and in the inbox.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const ACCENT = '#2457FF';

async function api(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  return page.evaluate(async ({ api, method, url, body }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  }, { api: API, method, url, body });
}

/** A small PNG made in the page, uploaded as the host's own asset (the brand logo). */
async function uploadLogo(page: Page): Promise<string> {
  return page.evaluate(async (api) => {
    const c = document.createElement('canvas');
    c.width = 120; c.height = 40;
    const g = c.getContext('2d') as CanvasRenderingContext2D;
    g.fillStyle = '#2457FF'; g.fillRect(0, 0, 120, 40);
    const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b as Blob), 'image/png'));
    const form = new FormData();
    form.append('file', new File([blob], 'logo.png', { type: 'image/png' }));
    form.append('want', 'image');
    const r = await fetch(`${api}/api/setups/assets`, { method: 'POST', credentials: 'include', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }, body: form });
    return String(((await r.json()) as { url?: string }).url ?? '');
  }, API);
}

async function stubState(): Promise<{ contacts: { hubspot: Array<{ email: string; data: Record<string, string>; writes: number }> } }> {
  const prev = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  try { return (await (await fetch(`${API}/api/crm/stub/state`)).json()) as never; } finally {
    if (prev === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; else process.env.NODE_TLS_REJECT_UNAUTHORIZED = prev;
  }
}

async function stubPost(path: string, body: unknown): Promise<void> {
  const prev = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  try {
    // A kept-alive socket the server already closed answers ECONNRESET once: try again.
    for (let i = 0; ; i++) {
      try { await fetch(`${API}/api/crm/stub/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Connection: 'close' }, body: JSON.stringify(body) }); break; } catch (e) { if (i >= 2) throw e; }
    }
  } finally {
    if (prev === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; else process.env.NODE_TLS_REJECT_UNAUTHORIZED = prev;
  }
}

const contact = async (email: string) => (await stubState()).contacts.hubspot.find((c) => c.email === email);

test.beforeAll(async () => {
  const prev = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  try {
    const live = (await (await fetch(`${API}/health/live`)).json()) as { emailOutbox?: boolean };
    if (!live.emailOutbox) throw new Error('Restart the backend with EMAIL_MODE=outbox before running webinar-branded-crm.spec.ts.');
    if ((await fetch(`${API}/api/crm/stub/state`)).status !== 200) throw new Error('Restart the backend with CRM_STUB=1 before running webinar-branded-crm.spec.ts.');
  } finally {
    if (prev === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; else process.env.NODE_TLS_REJECT_UNAUTHORIZED = prev;
  }
  await stubPost('reset', {});
});

async function setUp(page: Page, stamp: number): Promise<{ sessionId: string; slug: string }> {
  const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  const made = await api(page, 'POST', '/api/sessions', { name: `Branded launch ${stamp}`, date: `${day}T00:00:00.000Z`, startTime: '15:00', endTime: '16:00', timezone: 'UTC', description: 'Product launch and Q&A' });
  expect(made.status).toBe(201);
  const sessionId = String((made.json.session as { id?: string; _id?: string }).id ?? (made.json.session as { _id?: string })._id);
  const logo = await uploadLogo(page);
  expect(logo).toMatch(/^\/api\/setups\/assets\/.+\.png$/);
  const brand = await api(page, 'POST', '/api/brands', { name: `Acme ${stamp}`, colors: { accent: ACCENT, primary: '#FFFFFF', background: '#0B1F4D', surface: '#22325A', text: '#FFFFFF' }, fonts: { heading: 'Poppins', body: 'Inter' }, logo });
  expect(brand.status).toBeLessThan(300);
  const brandId = String((brand.json.brand as { id?: string; _id?: string }).id ?? (brand.json.brand as { _id?: string })._id);
  const slug = `acme-launch-${stamp}`;
  expect((await api(page, 'PUT', `/api/webinars/session/${sessionId}`, {})).status).toBe(200);
  const saved = await api(page, 'PUT', `/api/webinars/session/${sessionId}`, {
    brandId, slug,
    fields: [
      { id: 'company', label: 'Company', type: 'text', required: true },
      { id: 'size', label: 'Team size', type: 'choice', options: ['1-10', '11-50'], required: true },
      { id: 'topics', label: 'Topics', type: 'multi', options: ['Video', 'Audio'] },
      { id: 'phone', label: 'Phone', type: 'phone' },
      { id: 'news', label: 'Send me product news from Acme.', type: 'consent' },
    ],
    page: { theme: 'brand', speakers: [{ name: 'Sam Lee', title: 'CEO, Acme', bio: 'Ships things.' }], agenda: [{ at: '15:00', title: 'Welcome' }], thankYou: { message: 'See you at the launch, bring questions.' } },
  });
  expect(saved.status, JSON.stringify(saved.json)).toBe(200);
  return { sessionId, slug };
}

test('branded page, custom form, CSV answers, HubSpot sync with attended update, failing sync alert', async ({ page, browser }) => {
  test.setTimeout(300_000);
  const stamp = Date.now();
  await signIn(page);
  await page.goto('/dashboard');
  await api(page, 'DELETE', '/api/crm/hubspot'); // a fresh connect each run (404 when not connected)
  const { sessionId, slug } = await setUp(page, stamp);
  const visitor = await browser.newContext({ ignoreHTTPSErrors: true, storageState: SIGNED_OUT });
  const v = await visitor.newPage();
  try {
    // Host: connect the HubSpot stub from the webinar page (OAuth round trip), map Company, save.
    await page.goto(`/dashboard/schedule/${sessionId}/registration`);
    await expect(page.getByRole('heading', { name: 'Registration page' })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByLabel('Page preview').getByRole('img', { name: `Acme ${stamp}` })).toBeVisible();
    await page.getByTestId('crm-hubspot').getByRole('button', { name: 'Connect', exact: true }).click();
    await page.waitForURL(/crm=hubspot&connected=1/, { timeout: 60_000 });
    await expect(page.getByTestId('crm-hubspot').getByText(/Connected: cue-stub\.hubspot\.com/)).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('crm-hubspot').getByRole('radio').check();
    await page.getByLabel('Company goes to').selectOption('company');
    await page.getByRole('button', { name: 'Save CRM sync' }).click();
    await expect(page.getByText('Saved', { exact: true }).last()).toBeVisible();

    // Visitor: the branded page by its custom address, in the brand's colours and logo.
    await v.goto(`/register/${slug}`);
    await expect(v.getByRole('heading', { name: `Branded launch ${stamp}` })).toBeVisible({ timeout: 60_000 });
    await expect(v.getByRole('img', { name: `Acme ${stamp}` })).toBeVisible();
    const button = v.getByRole('button', { name: 'Register' });
    await expect(button).toHaveCSS('background-color', 'rgb(36, 87, 255)');
    await expect(button).toHaveCSS('color', 'rgb(255, 255, 255)');
    const heroBg = await v.locator('header').first().evaluate((el) => getComputedStyle(el.parentElement as HTMLElement).backgroundColor);
    expect(heroBg).toBe('rgb(11, 31, 77)');
    await expect(v.getByText('Sam Lee')).toBeVisible();
    await expect(v.getByLabel('Agenda').getByText('Welcome')).toBeVisible();

    // Incomplete: refused by the server, field by field.
    const email = `ana-${stamp}@example.test`;
    await v.getByLabel('Email', { exact: true }).fill(email);
    await v.getByLabel('Your name').fill('Ana Ruiz');
    await v.getByLabel(/I agree to receive emails/).check();
    await v.getByRole('button', { name: 'Register' }).click();
    await expect(v.getByText('"Company" is required.').first()).toBeVisible();
    await v.getByLabel('Company').fill('Acme Robotics');
    await v.getByRole('button', { name: 'Register' }).click();
    await expect(v.getByText('"Team size" is required.').first()).toBeVisible();
    await v.getByLabel('Team size').selectOption('11-50');
    await v.getByLabel('Video').check();
    await v.getByLabel('Phone (optional)').fill('+1 555 010 0199');
    await v.getByRole('button', { name: 'Register' }).click();
    await expect(v.getByText('You are registered')).toBeVisible();
    await expect(v.getByText('See you at the launch, bring questions.')).toBeVisible();

    // HubSpot (stub) received the contact with the mapped answer.
    await expect.poll(async () => (await contact(email))?.data.company, { timeout: 30_000 }).toBe('Acme Robotics');
    expect((await contact(email))?.data.cue_webinar_status).toMatch(/Registered/);

    // The answers in the registrant CSV and the attendee analytics CSV.
    await page.reload();
    const [csvDl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).first().click()]);
    const csv = fs.readFileSync(await csvDl.path() as string, 'utf8');
    for (const s of ['"Company"', '"Acme Robotics"', '"11-50"', '"Video"', `"'+1 555 010 0199"`]) expect(csv).toContain(s); // a leading + is defused like a formula (csvCell)
    const analytics = await page.evaluate(async (url) => (await fetch(url, { credentials: 'include', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } })).text(), `${API}/api/webinars/session/${sessionId}/analytics.csv`);
    expect(analytics).toContain('"Team size"');
    expect(analytics).toContain('"Acme Robotics"');
    await expect(page.getByTestId('attendee-answers').filter({ hasText: 'Acme Robotics' })).toBeVisible();

    // The show happens: Ana watches 21 minutes live. After it, HubSpot gets the attended update (reminder tick).
    const past = Date.now() - 2 * 3600_000;
    const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);
    const dayStart = new Date(past); dayStart.setUTCHours(0, 0, 0, 0);
    mongo(`db.sessions.updateOne({_id: ObjectId("${sessionId}")}, {$set: {date: new Date(${dayStart.getTime()}), startTime: "${hhmm(past)}", endTime: "${hhmm(past + 3600_000)}", status: "ended"}})`);
    mongo(`db.registrants.updateOne({email: "${email}"}, {$set: {"watch.liveSec": 1260, "watch.liveFirstAt": new Date(${past + 60_000}), "watch.liveLastAt": new Date(${past + 1320_000})}})`);
    await expect.poll(async () => (await contact(email))?.data.cue_webinar_status ?? '', { timeout: 150_000, intervals: [5000] }).toMatch(/Attended \(21 live minutes\)/);
    expect((await contact(email))?.data.cue_webinar_live_minutes).toBe('21');

    // A failing sync: HubSpot refuses the next contact; the webinar page shows the alert, the inbox has the line.
    // (Ana's minutes change, so the contact really is sent again: unchanged facts are never re-sent.)
    await stubPost('fault', { vendor: 'hubspot', fault: 'fatal' });
    mongo(`db.registrants.updateOne({email: "${email}"}, {$set: {"watch.liveSec": 1500}})`);
    expect((await api(page, 'POST', `/api/crm/session/${sessionId}/resend`)).status).toBe(200);
    await expect.poll(async () => mongo(`db.crmsyncs.countDocuments({state: "failed"})`), { timeout: 30_000 }).not.toBe('0');
    await page.goto(`/dashboard/schedule/${sessionId}/registration#crm`);
    await expect(page.getByTestId('crm-failure')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('crm-failure')).toContainText('did not reach HubSpot');
    await expect(page.locator('[data-testid="crm-contact"][data-state="failed"]').first()).toContainText('Stub CRM refused this contact');
    expect(Number(mongo(`db.notifications.countDocuments({kind: "crm_sync_failed"})`))).toBeGreaterThan(0);

    // Retry after the CRM recovers: the alert goes.
    await stubPost('fault', { vendor: 'hubspot', fault: 'none' });
    await page.getByTestId('crm-failure').getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByTestId('crm-failure')).toBeHidden({ timeout: 30_000 });
  } finally {
    await visitor.close();
    await stubPost('fault', { vendor: 'hubspot', fault: 'none' });
  }
});
