// Standalone check for Google sign-in from our own button (controllers/oauthController.ts getGoogleAuthUrl,
// googleCodeAuth): state, nonce and PKCE kept in an HTTP-only cookie, the code exchange, and the shared ID token
// verification (audience = our client id, nonce = the one this browser was given).
//
//   run (from backend/):  npx tsx src/controllers/__checks__/google-code.check.ts
//
// Needs nothing running: Google's token endpoint (axios.post) and ID token verification (OAuth2Client) are
// stubbed, and every case is refused before an account lookup, so the User model is never reached.

import { createRequire } from 'node:module';
import type { Request, Response } from 'express';

process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/never-used' /* never backend/.env's dev database; port 1 refuses any stray connect */;
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.FRONTEND_URL = 'https://app.cue.test';
const CLIENT = 'check-client.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_ID = CLIENT;
process.env.GOOGLE_CLIENT_SECRET = 'check-secret';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}\n`);
};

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

async function main(): Promise<void> {
  // Google's side, stubbed: the token endpoint answers `exchange`; the ID token carries `token` and is checked
  // for its audience the way google-auth-library does (a token for another client throws).
  let exchange: { status: number; data: Record<string, unknown> } = { status: 200, data: { id_token: 'id-token' } };
  let sent: URLSearchParams | null = null;
  let token: Record<string, unknown> = {};
  let audienceAsked: unknown = null;
  // The controller's own axios: tsx gives a dynamic import the ESM build and the controller the CommonJS one.
  const axios = createRequire(__filename)('axios') as { post: unknown };
  axios.post = async (url: string, body: string) => {
    if (url !== 'https://oauth2.googleapis.com/token') throw new Error(`unexpected POST ${url}`);
    sent = new URLSearchParams(body);
    return exchange;
  };
  const { OAuth2Client } = await import('google-auth-library');
  (OAuth2Client.prototype as unknown as { verifyIdToken: unknown }).verifyIdToken = async (o: { audience?: unknown }) => {
    audienceAsked = o.audience;
    if (token.aud !== o.audience) throw new Error('Wrong recipient, payload audience != requiredAudience');
    return { getPayload: () => token };
  };
  const oauth = await import('../oauthController');

  // The URL: state, nonce and PKCE, kept in one HTTP-only cookie.
  const started = fakeRes();
  oauth.getGoogleAuthUrl({} as Request, started.res);
  const url = new URL(String((started.out.body.data as { url?: string } | undefined)?.url ?? 'https://x.invalid'));
  const cookie = started.out.cookies.find(([name]) => name === 'gOauth');
  const [state, nonce, verifier] = (cookie?.[1] ?? '').split('.');
  t('the URL goes to Google\'s authorize endpoint', url.origin + url.pathname === 'https://accounts.google.com/o/oauth2/v2/auth');
  t('it asks for an OpenID code for our client and callback', url.searchParams.get('response_type') === 'code' && url.searchParams.get('client_id') === CLIENT
    && url.searchParams.get('redirect_uri') === 'https://app.cue.test/oauth/google/callback' && url.searchParams.get('scope') === 'openid email profile');
  t('state and nonce in the URL are the ones kept in the cookie', Boolean(state && nonce && verifier) && url.searchParams.get('state') === state && url.searchParams.get('nonce') === nonce);
  t('PKCE is S256 and the verifier never leaves the cookie', url.searchParams.get('code_challenge_method') === 'S256' && Boolean(url.searchParams.get('code_challenge')) && !url.search.includes(verifier));
  t('the cookie is HTTP-only on /api/oauth', Boolean(cookie && cookie[2].httpOnly === true && cookie[2].path === '/api/oauth'));
  t('state, nonce and verifier are different random values', new Set([state, nonce, verifier]).size === 3 && state.length >= 32);

  const kept = cookie?.[1] ?? '';
  const call = async (cookies: Record<string, string>, body: Record<string, unknown>) => {
    const { res, out } = fakeRes();
    await oauth.googleCodeAuth({ body, cookies } as unknown as Request, res);
    return out;
  };

  // State (login CSRF): no cookie, or a different state, is refused before Google is asked.
  sent = null;
  const noCookie = await call({}, { code: 'c', state });
  t('no kept state (another browser, expired) is refused 400 state', noCookie.status === 400 && noCookie.body.code === 'state' && sent === null);
  const wrongState = await call({ gOauth: kept }, { code: 'c', state: `${state}x` });
  t('a different state is refused 400 state', wrongState.status === 400 && wrongState.body.code === 'state' && sent === null);
  t('the cookie is cleared after any attempt', wrongState.cleared.includes('gOauth'));
  const noCode = await call({ gOauth: kept }, { state });
  t('a missing code is refused 400', noCode.status === 400 && sent === null);

  // The exchange carries the PKCE verifier, the secret and the same redirect URI.
  token = { sub: 'g-1', email: 'sam@cue.dev', email_verified: true, aud: CLIENT, nonce: 'someone-elses-nonce' };
  const replay = await call({ gOauth: kept }, { code: 'the-code', state });
  const form = sent as URLSearchParams | null;
  t('the code is exchanged with the kept verifier, our secret and callback', form !== null && form.get('code') === 'the-code' && form.get('code_verifier') === verifier
    && form.get('client_secret') === 'check-secret' && form.get('redirect_uri') === 'https://app.cue.test/oauth/google/callback' && form.get('grant_type') === 'authorization_code');
  t('the ID token is checked against our client id', audienceAsked === CLIENT);
  t('an ID token minted with another nonce is refused 400 nonce', replay.status === 400 && replay.body.code === 'nonce');

  token = { sub: 'g-1', email: 'sam@cue.dev', email_verified: true, aud: 'another-app.apps.googleusercontent.com', nonce };
  const otherClient = await call({ gOauth: kept }, { code: 'the-code', state });
  t('an ID token issued to another Google client is refused 400', otherClient.status === 400 && otherClient.body.code === 'token');

  token = { sub: 'g-1', email: 'sam@cue.dev', email_verified: true, aud: CLIENT };
  const noNonce = await call({ gOauth: kept }, { code: 'the-code', state });
  t('an ID token without a nonce is refused 400 nonce', noNonce.status === 400 && noNonce.body.code === 'nonce');

  exchange = { status: 400, data: { error: 'invalid_grant' } };
  const refused = await call({ gOauth: kept }, { code: 'used-code', state });
  t('a code Google refuses (used, expired, wrong verifier) is 400, not 500', refused.status === 400 && refused.body.code === 'exchange');
  exchange = { status: 200, data: {} };
  const noIdToken = await call({ gOauth: kept }, { code: 'the-code', state });
  t('an answer without an ID token is refused 400', noIdToken.status === 400 && noIdToken.body.code === 'exchange');

  // The button Google draws (POST /google) goes through the same verification: another client is refused too.
  const issued = fakeRes();
  oauth.googleNonce({} as Request, issued.res);
  const gNonce = (issued.out.body.data as { nonce?: string } | undefined)?.nonce ?? '';
  token = { sub: 'g-1', email: 'sam@cue.dev', email_verified: true, aud: 'another-app.apps.googleusercontent.com', nonce: gNonce };
  const credential = fakeRes();
  await oauth.googleAuth({ body: { credential: 'id-token' }, cookies: { gNonce } } as unknown as Request, credential.res);
  t('the credential path refuses another client\'s token the same way', credential.out.status === 400 && credential.out.body.code === 'token');

  // Providers: the code flow is offered only with the secret.
  const providers = fakeRes();
  oauth.oauthProviders({} as Request, providers.res);
  const p = providers.out.body.data as { google?: boolean; googleCode?: boolean } | undefined;
  t('providers say the Google code flow is available', p?.google === true && p.googleCode === true);
}

main()
  .catch((error: unknown) => { failed++; process.stdout.write(`FAIL checks threw: ${(error as Error).message}\n`); })
  .finally(() => {
    process.stdout.write(`google-code: ${passed} passed, ${failed} failed\n`);
    process.exit(failed ? 1 : 0);
  });
