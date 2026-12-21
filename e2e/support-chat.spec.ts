import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, SIGNED_OUT, resetSession } from './support/helpers';

/**
 * Support chat from the green room (frontend components/support, backend
 * routes/supportRoutes.ts): a link guest opens "Talk to a person", sees the
 * diagnostics that will be attached and sends a message.
 *
 * With E2E_SUPPORT_EMAIL set to the backend's SUPPORT_EMAIL, the team's email
 * is read back from the outbox (the backend MUST run with EMAIL_MODE=outbox;
 * this file checks /health/live first). Without it, the thread is read back
 * through the API instead.
 */

const API = process.env.E2E_API_URL ?? 'https://localhost:8000';
const OUTBOX = process.env.E2E_OUTBOX_DIR ?? path.resolve(__dirname, '../backend/.outbox');
const SUPPORT_EMAIL = process.env.E2E_SUPPORT_EMAIL ?? '';

interface Mail { to: string; subject: string; text?: string; replyTo?: string }

function outbox(to: string): Mail[] {
  if (!fs.existsSync(OUTBOX)) return [];
  return fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json')).sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as Mail)
    .filter((m) => m.to.toLowerCase() === to.toLowerCase());
}

async function api(page: Page, url: string): Promise<{ status: number; json: Record<string, unknown> }> {
  return page.evaluate(async ({ api, url }) => {
    const r = await fetch(`${api}${url}`, { credentials: 'include', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  }, { api: API, url });
}

test.use({ storageState: SIGNED_OUT });
test.beforeEach(() => resetSession());

test.beforeAll(async () => {
  const prev = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // the local API uses the dev certificate
  try {
    const live = (await (await fetch(`${API}/health/live`)).json()) as { emailOutbox?: boolean };
    if (!live.emailOutbox) throw new Error('The backend is sending real email. Restart it with EMAIL_MODE=outbox (e2e/README.md) before running support-chat.spec.ts.');
  } finally {
    if (prev === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; else process.env.NODE_TLS_REJECT_UNAUTHORIZED = prev;
  }
});

test('a guest in the green room asks support for help, with diagnostics', async ({ page }) => {
  const stamp = Date.now();
  const message = `My camera shows black (${stamp})`;
  const before = SUPPORT_EMAIL ? outbox(SUPPORT_EMAIL).length : 0;

  await page.goto(E2E.guestLink);
  await page.getByLabel('Your name').fill('Support Guest', { timeout: 120_000 });
  await page.getByRole('button', { name: /Join now/i }).click();
  await expect(page.getByText('Ready when you are')).toBeVisible({ timeout: 120_000 });

  await page.getByRole('button', { name: /^Talk to a person/i }).click();
  const panel = page.getByRole('dialog', { name: 'Talk to a person' });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('switch', { name: 'Attach diagnostics' })).toHaveAttribute('aria-checked', 'true');
  await panel.getByRole('button', { name: /See exactly what is attached/ }).click();
  await expect(panel.getByText('Green room')).toBeVisible();

  // A guest is not signed in and has no real email: the panel offers a field, and only a valid address may go.
  // Left empty after that, so nothing could ever be mailed to a person.
  const emailBox = panel.getByLabel('Leave an email so we can reply');
  await expect(emailBox).toBeVisible();
  await panel.getByLabel('Your message').fill(message);
  await emailBox.fill('not-an-email');
  await expect(panel.getByText('That email does not look right.')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Send' })).toBeDisabled();
  await emailBox.fill('');
  await panel.getByRole('button', { name: 'Send' }).click();
  await expect(panel.getByText(message)).toBeVisible({ timeout: 30_000 });
  // The promise follows the server's SUPPORT_REPLY_HOURS (default 24: "a day").
  await expect(panel.getByTestId('support-expected')).toBeVisible();

  if (SUPPORT_EMAIL) {
    await expect.poll(() => outbox(SUPPORT_EMAIL).length, { timeout: 30_000, message: `support email in ${OUTBOX}` }).toBeGreaterThan(before);
    const mail = outbox(SUPPORT_EMAIL).at(-1);
    expect(mail?.text).toContain(message);
    expect(mail?.text).toContain('Page: green-room');
    expect(mail?.text).toContain('Role: guest');
  } else {
    const { status, json } = await api(page, '/api/support/threads');
    expect(status).toBe(200);
    const threads = json.threads as Array<{ messages: Array<{ body: string }>; context?: { page?: string; role?: string } }>;
    const mine = threads.find((t) => t.messages.some((m) => m.body === message));
    expect(mine?.context?.page).toBe('green-room');
    expect(mine?.context?.role).toBe('guest');
  }
});
