import fs from 'node:fs';
import { test as base } from '@playwright/test';
import { HOST_STATE } from './global-setup';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { resetTarget, clearRateLimits } = require('../../scripts/ci/rate-limits.cjs') as {
  resetTarget: () => { host: string; port: number } | null;
  clearRateLimits: (target: { host: string; port: number }) => Promise<number>;
};

export * from '@playwright/test';

/**
 * Sign-ins rotate: each refresh token works once, and a used one presented
 * again ends the whole sign-in (backend services/signInSession). Every test
 * starts from the saved host state, so the saved refresh token must be
 * renewed before each test and the new one written back; otherwise the
 * second test to need a refresh would present a spent token and sign every
 * later test out. Tests run one at a time (workers: 1).
 */

type Cookie = { name: string; value: string; domain: string; path: string; expires: number; httpOnly: boolean; secure: boolean; sameSite: 'Strict' | 'Lax' | 'None' };
type State = { cookies: Cookie[]; origins: Array<{ origin: string; localStorage: Array<{ name: string; value: string }> }> };

async function renewHostState(): Promise<State | null> {
  let state: State;
  try { state = JSON.parse(fs.readFileSync(HOST_STATE, 'utf8')) as State; } catch { return null; }
  const refresh = state.cookies.find((c) => c.name === 'refreshToken');
  if (!refresh) return state;
  const prev = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // the local API uses the dev certificate
  try {
    const api = process.env.E2E_API_URL ?? 'https://localhost:8000';
    const r = await fetch(`${api}/api/auth/refresh`, { method: 'POST', headers: { Cookie: `refreshToken=${refresh.value}`, Origin: process.env.E2E_BASE_URL ?? 'https://localhost:3000' } });
    if (!r.ok) return state;
    const body = (await r.json()) as { data?: { accessToken?: string } };
    const token = body.data?.accessToken;
    if (!token) return state;
    for (const line of r.headers.getSetCookie()) {
      const [pair] = line.split(';');
      const [name, ...rest] = pair.split('=');
      const value = rest.join('=');
      if (name === 'refreshToken' && value) refresh.value = value;
    }
    for (const c of state.cookies) if (c.name === 'accessToken') c.value = token;
    for (const o of state.origins) for (const item of o.localStorage) if (item.name === 'token') item.value = token;
    fs.writeFileSync(HOST_STATE, JSON.stringify(state, null, 2));
    return state;
  } catch {
    return state;
  } finally {
    if (prev === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; else process.env.NODE_TLS_REJECT_UNAUTHORIZED = prev;
  }
}

/**
 * A long CI shard runs many studio specs against one guest link and one
 * account, and would trip the API's rate limits (30 guest joins an hour per
 * link, 60 heavy jobs an hour, sign-ups, ...). With E2E_RESET_RATE_LIMITS=1
 * (CI only, its own throwaway Redis) the counts are cleared once before each
 * spec file. The limits are unchanged; scripts/ci/rate-limits.cjs.
 */
let clearedFor = '';

export const test = base.extend<{ freshRateLimits: void }>({
  freshRateLimits: [async ({}, use, testInfo) => {
    const target = resetTarget();
    if (target && testInfo.file !== clearedFor) {
      await clearRateLimits(target);
      clearedFor = testInfo.file;
    }
    await use();
  }, { auto: true }],
  storageState: async ({ storageState }, use) => {
    if (storageState === HOST_STATE) await use((await renewHostState()) ?? storageState);
    else await use(storageState);
  },
});
