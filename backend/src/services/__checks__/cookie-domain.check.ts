// Standalone check for the shared sign-in cookie domain (COOKIE_DOMAIN; docs/DEPLOY.md section 5,
// docs/security/COOKIE_DOMAIN_REVIEW.md): the env rule (utils/cookieDomain.ts), the Set-Cookie headers
// of a sign-in and a sign-out (services/signInSession.ts) with and without the shared domain, and the
// cross-site check covering the refresh cookie (middleware/origin.ts).
//
//   run (from backend/):  npx tsx src/services/__checks__/cookie-domain.check.ts
//
// Needs nothing running: the refresh-token row write is stubbed, responses are in-memory.

import http from 'node:http';
import net from 'node:net';
import express, { type NextFunction, type Request, type Response } from 'express';

process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/never-used' /* never backend/.env's dev database; port 1 refuses any stray connect */;
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.FRONTEND_URL = 'https://app.cue.example';
delete process.env.COOKIE_DOMAIN;

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}\n`);
};

function fakeResponse(): Response {
  const raw = new http.ServerResponse(new http.IncomingMessage(new net.Socket()));
  Object.setPrototypeOf(raw, express.response);
  const res = raw as unknown as Response;
  (res as unknown as { req: unknown }).req = { secret: undefined };
  return res;
}

function setCookies(res: Response): string[] {
  const h = res.getHeader('Set-Cookie');
  return Array.isArray(h) ? h.map(String) : h ? [String(h)] : [];
}

const named = (lines: string[], name: string) => lines.filter((l) => l.startsWith(`${name}=`));
const attr = (line: string, a: string) => line.split(';').map((s) => s.trim().toLowerCase()).some((s) => s === a.toLowerCase() || s.startsWith(`${a.toLowerCase()}=`));
const domainOf = (line: string) => /;\s*Domain=([^;]+)/i.exec(line)?.[1] ?? '';
const expired = (line: string) => /Expires=Thu, 01 Jan 1970/i.test(line);

async function main(): Promise<void> {
  const { readCookieDomain } = await import('../../utils/cookieDomain');

  // The env rule
  const app = 'https://app.cue.example';
  const api = 'https://api.cue.example';
  t('empty = API host only', JSON.stringify(readCookieDomain('', app, api)) === JSON.stringify({ ok: true, domain: '' }));
  const dot = readCookieDomain('.Cue.Example', app, api);
  t('leading dot and case are normalised', dot.ok && dot.domain === 'cue.example');
  t('a domain not containing the web app is refused', !readCookieDomain('.other.example', app, api).ok);
  t('a domain not containing the API is refused', !readCookieDomain('.cue.example', app, 'https://api.elsewhere.example').ok);
  t('every FRONTEND_URL origin must be under it', !readCookieDomain('.cue.example', `${app},https://cue-staging.example`, '').ok);
  t('a single label (com, localhost) is refused', !readCookieDomain('localhost', 'https://app.localhost', '').ok && !readCookieDomain('.com', app, '').ok);
  t('scheme, port or path is refused', !readCookieDomain('https://cue.example', app, '').ok && !readCookieDomain('cue.example:443', app, '').ok);
  t('a shared hosting suffix is refused', !readCookieDomain('.vercel.app', 'https://cue.vercel.app', '').ok);
  t('a two-label local test domain passes', readCookieDomain('.cue.localhost', 'https://app.cue.localhost:3443', 'https://api.cue.localhost:8443').ok);
  t('production, two hosts, unset: refused', !readCookieDomain('', app, api, true).ok);
  t('production, one host, unset: fine', readCookieDomain('', app, app, true).ok);
  t('production, no PUBLIC_API_URL, unset: fine', readCookieDomain('', app, '', true).ok);
  t('development, two hosts, unset: host only', readCookieDomain('', app, api, false).ok);
  t('the web app on the domain itself passes', readCookieDomain('cue.example', 'https://cue.example', api).ok);

  const { env } = await import('../../config/env');
  const RefreshToken = (await import('../../models/RefreshToken')).default;
  (RefreshToken as unknown as { create: () => Promise<unknown> }).create = async () => ({});
  const { startSignIn, clearSignInCookies } = await import('../signInSession');
  const user = { _id: '64b000000000000000000001', email: 'c@cue.example', tokenVersion: 0 } as unknown as Parameters<typeof startSignIn>[1];

  // Host only (unset): exactly today's cookies, one of each, no Domain.
  env.COOKIE_DOMAIN = '';
  let res = fakeResponse();
  await startSignIn(res, user);
  let lines = setCookies(res);
  let access = named(lines, 'accessToken');
  t('host only: one access cookie', access.length === 1);
  t('host only: no Domain on it', domainOf(access[0] ?? '') === '');
  t('host only: HttpOnly, Secure, Path=/', attr(access[0] ?? '', 'HttpOnly') && attr(access[0] ?? '', 'Secure') && /Path=\/(;|$)/.test(access[0] ?? ''));
  t('host only: refresh cookie on /api/auth without Domain', named(lines, 'refreshToken').length === 1 && /Path=\/api\/auth/.test(named(lines, 'refreshToken')[0]) && domainOf(named(lines, 'refreshToken')[0]) === '');

  res = fakeResponse();
  clearSignInCookies(res);
  lines = setCookies(res);
  t('host only sign-out: access cleared once without Domain', named(lines, 'accessToken').length === 1 && expired(named(lines, 'accessToken')[0]) && domainOf(named(lines, 'accessToken')[0]) === '');

  // Shared domain: the access cookie on the parent domain, the old host-only one expired beside it.
  env.COOKIE_DOMAIN = 'cue.example';
  res = fakeResponse();
  await startSignIn(res, user, { remember: true });
  lines = setCookies(res);
  access = named(lines, 'accessToken');
  const live = access.filter((l) => !expired(l));
  const gone = access.filter(expired);
  t('shared: one live access cookie', live.length === 1);
  t('shared: it carries Domain=cue.example', domainOf(live[0] ?? '') === 'cue.example');
  t('shared: HttpOnly, Secure, SameSite, Path=/', attr(live[0] ?? '', 'HttpOnly') && attr(live[0] ?? '', 'Secure') && attr(live[0] ?? '', 'SameSite') && /Path=\/(;|$)/.test(live[0] ?? ''));
  t('shared: the host-only copy is expired (never two accessToken cookies)', gone.length === 1 && domainOf(gone[0]) === '');
  t('shared: the expiry comes before the new cookie', lines.indexOf(gone[0]) < lines.indexOf(live[0]));
  const refresh = named(lines, 'refreshToken');
  t('shared: the refresh cookie stays on the API host', refresh.length === 1 && domainOf(refresh[0]) === '' && /Path=\/api\/auth/.test(refresh[0]));

  res = fakeResponse();
  clearSignInCookies(res);
  lines = setCookies(res);
  access = named(lines, 'accessToken');
  t('shared sign-out: the domain cookie is cleared with the same Domain', access.some((l) => expired(l) && domainOf(l) === 'cue.example'));
  t('shared sign-out: the host-only copy is cleared too', access.some((l) => expired(l) && domainOf(l) === ''));
  t('shared sign-out: every access line is an expiry', access.every(expired));
  t('shared sign-out: refresh cookies cleared on both paths', named(lines, 'refreshToken').filter(expired).length === 2);
  env.COOKIE_DOMAIN = '';

  // Cross-site check: a sibling subdomain is the same site, so the origin list must refuse it.
  const { rejectCrossSite } = await import('../../middleware/origin');
  const run = (cookies: Record<string, string>, origin: string | undefined, method = 'POST'): number => {
    let status = 0;
    const req = { method, path: '/api/auth/refresh', cookies, headers: origin ? { origin } : {} } as unknown as Request;
    const res2 = { status: (s: number) => { status = s; return { json: () => undefined }; } } as unknown as Response;
    const next: NextFunction = () => { status = 200; };
    rejectCrossSite(req, res2, next);
    return status;
  };
  t('access cookie from another subdomain is refused', run({ accessToken: 'x' }, 'https://blog.cue.example') === 403);
  t('refresh cookie alone from another subdomain is refused', run({ refreshToken: 'x' }, 'https://blog.cue.example') === 403);
  t('refresh cookie from the web app passes', run({ refreshToken: 'x' }, app) === 200);
  t('no Origin (server to server) passes', run({ refreshToken: 'x' }, undefined) === 200);
  t('a read (GET) is not checked', run({ accessToken: 'x' }, 'https://blog.cue.example', 'GET') === 200);

  process.stdout.write(`cookie-domain: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e: unknown) => { process.stdout.write(`FAIL ${(e as Error).stack ?? String(e)}\n`); process.exit(1); });
