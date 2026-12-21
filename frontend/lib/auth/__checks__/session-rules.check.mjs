// Run (from frontend/): node --experimental-strip-types lib/auth/__checks__/session-rules.check.mjs
// A sign-in held only in the HTTP-only cookie counts as signed in and renews; the token is never copied to readable storage.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { signedIn, renewAfter401, expiresAt, userIdOf, renewalDue, afterSignInEnded, expiredSignInUrl, PROTECTED_PATHS } = await import('../sessionRules.ts');
let fail = 0;
let pass = 0;
const t = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) pass++; else fail++;
  if (!ok) console.log(`FAIL ${name}  got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (payload) => `${b64({ alg: 'HS256' })}.${b64(payload)}.sig`;

t('kept token = signed in', signedIn({ stored: true, cookie: false }), true);
t('cookie alone = signed in', signedIn({ stored: false, cookie: true }), true);
t('nothing = signed out', signedIn({ stored: false, cookie: false }), false);

t('401 with a kept token renews', renewAfter401({ stored: true, cookie: false }, undefined), true);
t('401 in a cookie sign-in renews', renewAfter401({ stored: false, cookie: true }, 'signed-out'), true);
t('401 for a stale cookie nobody knew of renews', renewAfter401({ stored: false, cookie: false }, 'token-expired'), true);
t('401 for a visitor who sent nothing does not renew', renewAfter401({ stored: false, cookie: false }, 'signed-out'), false);
t('401 without a code from a visitor does not renew', renewAfter401({ stored: false, cookie: false }, undefined), false);

t('expiry read from the token', expiresAt(jwt({ exp: 1700000000 })), 1700000000000);
t('no expiry -> null', expiresAt(jwt({ userId: 'u' })), null);
t('garbage -> null', expiresAt('not.a.jwt'), null);
t('null -> null', expiresAt(null), null);
t('user from userId', userIdOf(jwt({ userId: 'abc' })), 'abc');
t('user from sub', userIdOf(jwt({ sub: 'xyz' })), 'xyz');
t('no user -> null', userIdOf(jwt({ exp: 1 })), null);

t('renewal follows the kept token', renewalDue(10_000, 50_000, 2_000), 8_000);
t('renewal follows the cookie sign-in without a kept token', renewalDue(null, 50_000, 2_000), 48_000);
t('nothing known -> no timer', renewalDue(null, null, 2_000), null);

// An ended sign-in: to sign in, or only clear the stale cookies.
const nobody = { stored: false, cookie: false };
const known = { stored: false, cookie: true };
t('known sign-in ended on the dashboard -> sign in', afterSignInEnded(known, '/dashboard'), 'sign-in');
t('known sign-in ended on a public page -> sign in', afterSignInEnded({ stored: true, cookie: false }, '/p/show'), 'sign-in');
t('stale cookie nobody knew of, dashboard -> sign in', afterSignInEnded(nobody, '/dashboard'), 'sign-in');
t('stale cookie nobody knew of, nested dashboard page -> sign in', afterSignInEnded(nobody, '/dashboard/projects/1'), 'sign-in');
t('stale cookie nobody knew of, studio -> sign in', afterSignInEnded(nobody, '/studio/abc'), 'sign-in');
t('stale cookie nobody knew of, public page -> clear only', afterSignInEnded(nobody, '/p/show'), 'clear');
t('stale cookie nobody knew of, landing -> clear only', afterSignInEnded(nobody, '/'), 'clear');
t('stale cookie nobody knew of, egress overlay -> clear only', afterSignInEnded(nobody, '/overlay/x'), 'clear');
t('join link never sent away', afterSignInEnded(known, '/join/tok'), 'clear');
t('sign-in page never sent away', afterSignInEnded(nobody, '/signin'), 'clear');
t('a /studiox page is not the studio', afterSignInEnded(nobody, '/studiox'), 'clear');
t('expired url keeps the page and query', expiredSignInUrl('/dashboard/library', '?tab=a&b=1'), '/signin?expired=true&redirect=%2Fdashboard%2Flibrary%3Ftab%3Da%26b%3D1');
t('dashboard is protected', PROTECTED_PATHS.includes('/dashboard'), true);

// The wiring: the profile decides by the server's answer, and a cookie sign-in's renewed token is not stored.
const here = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => fs.readFileSync(path.join(here, '..', '..', '..', p), 'utf8');
const profile = read('contexts/UserProfileContext.tsx');
t('profile does not decide by a readable cookie', /document\.cookie/.test(profile), false);
t('profile asks the server through the renewing fetch', /fetchSignedIn\(/.test(profile), true);
t('profile reports a cookie sign-in', /noteCookieSession\(/.test(profile), true);
const session = read('lib/auth/session.ts');
t('renewal keeps a token only where one was kept', /if \(storedToken\(\)\) rememberToken\(fresh\);/.test(session), true);
t('renewal never writes the cookie sign-in token to storage', /localStorage\.setItem/.test(session), false);
t('an ended sign-in is acted on even when the page never knew the user', /if \(ending \|\| typeof window === 'undefined'\) return;/.test(session), true);
t('ended sign-in goes to the expired sign-in page with the way back', /expiredSignInUrl\(pathname, search\)/.test(session), true);
const middleware = read('middleware.ts');
t('middleware lets /signin?expired=true load on a stale cookie', /isAuthRoute && token && !expired/.test(middleware), true);
t('middleware and the page share the protected list', /PROTECTED_PATHS/.test(middleware), true);
const verify = read('app/verify/[token]/page.tsx');
t('verify link does not copy the token to readable storage', /rememberToken|localStorage\.setItem/.test(verify), false);
const socket = read('contexts/SocketContext.tsx');
t('socket connects for a cookie sign-in', /cookieSessionUser\(\)/.test(socket), true);

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
