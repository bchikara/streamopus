import { chromium, type FullConfig } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { E2E } from './helpers';

/**
 * Signs the test host in once per run and saves the session for every test.
 * Signing in per test hit the backend's limit (10 sign-ins per 15 minutes per
 * email) and made the suite fail at random.
 */
export const HOST_STATE = path.join(__dirname, '../.auth/host.json');

/** True when the saved session's token is still accepted by the API (so no new sign-in is needed). */
async function savedSessionWorks(): Promise<boolean> {
  try {
    const state = JSON.parse(fs.readFileSync(HOST_STATE, 'utf8')) as { origins: Array<{ localStorage: Array<{ name: string; value: string }> }> };
    const token = state.origins.flatMap((o) => o.localStorage).find((i) => i.name === 'token')?.value;
    if (!token) return false;
    const prev = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // the local API uses the dev certificate
    try {
      const r = await fetch(`${process.env.E2E_API_URL ?? 'https://localhost:8000'}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
      return r.ok;
    } finally { if (prev === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; else process.env.NODE_TLS_REJECT_UNAUTHORIZED = prev; }
  } catch { return false; }
}

export default async function globalSetup(config: FullConfig): Promise<void> {
  const baseURL = config.projects[0]?.use.baseURL ?? 'https://localhost:3000';
  fs.mkdirSync(path.dirname(HOST_STATE), { recursive: true });
  if (await savedSessionWorks()) return; // repeated runs reuse it instead of signing in again
  const browser = await chromium.launch({ channel: 'chrome' });
  const page = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage();
  await page.goto(`${baseURL}/signin`);
  await page.getByPlaceholder('you@example.com').fill(E2E.email);
  await page.getByPlaceholder('Enter your password').fill(E2E.password);
  await page.getByPlaceholder('Enter your password').press('Enter');
  try {
    await page.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 120_000 });
  } catch {
    const alert = await page.getByRole('alert').allInnerTexts().catch(() => []);
    throw new Error(`Test host could not sign in: ${alert.filter(Boolean).join(' ') || 'no message'}`);
  }
  await page.context().storageState({ path: HOST_STATE });
  await browser.close();
}
