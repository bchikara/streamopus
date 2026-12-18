// Standalone check for the Google ID token nonce and g_csrf_token double submit (utils/identityRules.ts
// googleTokenVerdict), plus the controller using them (controllers/oauthController.ts googleNonce/googleAuth).
//
//   run (from backend/):  npx tsx src/utils/__checks__/google-nonce.check.ts
//
// Needs nothing running: the controller part stubs Google's token verification (no network) and the User
// model is never reached because every case is refused before an account lookup.

import type { Request, Response } from 'express';
import { googleTokenVerdict } from '../identityRules';

process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/never-used' /* never backend/.env's dev database; port 1 refuses any stray connect */;
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.GOOGLE_CLIENT_ID = 'check-client.apps.googleusercontent.com';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}\n`);
};

// Pure rule
const n = 'n0nce-abcdefghijklmnopqrstuvwxyz012';
t('matching nonce passes', googleTokenVerdict({ tokenNonce: n, keptNonce: n, bodyCsrf: undefined, cookieCsrf: undefined }).ok);
const noCookie = googleTokenVerdict({ tokenNonce: n, keptNonce: undefined, bodyCsrf: undefined, cookieCsrf: undefined });
t('no kept nonce (other browser, expired) is refused', !noCookie.ok && noCookie.reason === 'nonce');
t('token without nonce is refused', !googleTokenVerdict({ tokenNonce: undefined, keptNonce: n, bodyCsrf: undefined, cookieCsrf: undefined }).ok);
t('different nonce is refused', !googleTokenVerdict({ tokenNonce: `${n.slice(0, -1)}x`, keptNonce: n, bodyCsrf: undefined, cookieCsrf: undefined }).ok);
t('empty nonces never match', !googleTokenVerdict({ tokenNonce: '', keptNonce: '', bodyCsrf: undefined, cookieCsrf: undefined }).ok);
t('csrf body with matching cookie passes', googleTokenVerdict({ tokenNonce: n, keptNonce: n, bodyCsrf: 'c1', cookieCsrf: 'c1' }).ok);
const csrfMissing = googleTokenVerdict({ tokenNonce: n, keptNonce: n, bodyCsrf: 'c1', cookieCsrf: undefined });
t('csrf body without cookie is refused', !csrfMissing.ok && csrfMissing.reason === 'csrf');
t('csrf body different from cookie is refused', !googleTokenVerdict({ tokenNonce: n, keptNonce: n, bodyCsrf: 'c1', cookieCsrf: 'c2' }).ok);
t('csrf checked before nonce', (() => { const v = googleTokenVerdict({ tokenNonce: 'a', keptNonce: 'b', bodyCsrf: 'c1', cookieCsrf: 'c2' }); return !v.ok && v.reason === 'csrf'; })());

interface Answer { status: number; body: Record<string, unknown>; cookies: Array<[string, string, Record<string, unknown>]>; cleared: string[] }

function fakeRes(): { res: Response; out: Answer } {
  const out: Answer = { status: 200, body: {}, cookies: [], cleared: [] };
  const res = {
    status(code: number) { out.status = code; return res; },
    json(body: Record<string, unknown>) { out.body = body; return res; },
    cookie(name: string, value: string, opts: Record<string, unknown>) { out.cookies.push([name, value, opts]); return res; },
    clearCookie(name: string) { out.cleared.push(name); return res; },
  };
  return { res: res as unknown as Response, out };
}

async function controllerChecks(): Promise<void> {
  const { OAuth2Client } = await import('google-auth-library');
  let payload: Record<string, unknown> = {};
  (OAuth2Client.prototype as unknown as { verifyIdToken: unknown }).verifyIdToken = async () => ({ getPayload: () => payload });
  const oauth = await import('../../controllers/oauthController');

  const issued = fakeRes();
  oauth.googleNonce({} as Request, issued.res);
  const nonce = (issued.out.body.data as { nonce?: string } | undefined)?.nonce ?? '';
  const cookie = issued.out.cookies.find(([name]) => name === 'gNonce');
  t('nonce endpoint answers a 32-char nonce', /^[A-Za-z0-9_-]{32}$/.test(nonce));
  t('nonce is kept in an HTTP-only cookie on /api/oauth', Boolean(cookie && cookie[1] === nonce && cookie[2].httpOnly === true && cookie[2].path === '/api/oauth'));

  const call = async (cookies: Record<string, string>, body: Record<string, unknown>) => {
    const { res, out } = fakeRes();
    await oauth.googleAuth({ body: { credential: 'id-token', ...body }, cookies } as unknown as Request, res);
    return out;
  };
  payload = { sub: 'g-1', email: 'sam@cue.dev', email_verified: true, nonce: 'someone-elses-nonce' };
  const replay = await call({ gNonce: nonce }, {});
  t('token minted with another nonce is refused 400 nonce', replay.status === 400 && replay.body.code === 'nonce');
  t('the nonce cookie is cleared after any attempt', replay.cleared.includes('gNonce'));
  payload = { sub: 'g-1', email: 'sam@cue.dev', email_verified: true, nonce };
  const noCookieCall = await call({}, {});
  t('right nonce but no cookie (login CSRF) is refused', noCookieCall.status === 400 && noCookieCall.body.code === 'nonce');
  const csrf = await call({ gNonce: nonce, g_csrf_token: 'a' }, { g_csrf_token: 'b' });
  t('g_csrf_token mismatch is refused 400 csrf', csrf.status === 400 && csrf.body.code === 'csrf');
}

controllerChecks()
  .catch((error: unknown) => { failed++; process.stdout.write(`FAIL controller checks threw: ${(error as Error).message}\n`); })
  .finally(() => {
    process.stdout.write(`google-nonce: ${passed} passed, ${failed} failed\n`);
    process.exit(failed ? 1 : 0);
  });
