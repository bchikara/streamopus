// Standalone check: the page someone was heading to survives the email links (sign up -> verify -> signed in)
// (utils/returnPath.ts, controllers/authController.ts signup/verifyEmail, userSessionController resendVerification).
//
//   run (from backend/):  npx tsx src/utils/__checks__/return-path.check.ts
//
// Needs nothing running: the User model's lookups are stubbed and every email goes to a temporary outbox
// (EMAIL_MODE=outbox is forced before anything loads, so nothing can be sent).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Request, Response } from 'express';
import { safeReturnPath, signinPathWith } from '../returnPath';

const outbox = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-return-check-'));
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = outbox;
process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/never-used' /* never backend/.env's dev database; port 1 refuses any stray connect */;
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}\n`);
};

// Pure rule (mirrors frontend lib/auth/safeRedirect.ts)
t('same-site path kept with its query', safeReturnPath('/join/abc?role=producer') === '/join/abc?role=producer');
t('absolute URL refused', safeReturnPath('https://evil.test/x') === null);
t('protocol-relative refused', safeReturnPath('//evil.test') === null);
t('backslash refused', safeReturnPath('/\\evil.test') === null);
t('tab trick refused', safeReturnPath('/\t/evil.test') === null);
t('sign-in pages refused', safeReturnPath('/signin?redirect=/x') === null && safeReturnPath('/signup') === null);
t('non-string refused', safeReturnPath({ toString: () => '/x' }) === null);
t('sign-in link carries a safe path', signinPathWith('/join/abc') === '/signin?redirect=%2Fjoin%2Fabc');
t('sign-in link drops an unsafe path', signinPathWith('https://evil.test') === '/signin');

interface Row { _id: string; name: string; email: string; provider: string; emailVerified: boolean; emailVerificationToken?: string; emailVerificationRedirect?: string; save: () => Promise<void> }

const fakeRes = () => {
  const out: { status: number; body: Record<string, unknown> } = { status: 200, body: {} };
  const res = {
    status(code: number) { out.status = code; return res; },
    json(body: Record<string, unknown>) { out.body = body; return res; },
    cookie() { return res; },
    clearCookie() { return res; },
  };
  return { res: res as unknown as Response, out };
};

const lastMail = (): { text?: string } => {
  const files = fs.readdirSync(outbox).filter((f) => f.endsWith('.json')).sort((a, b) => fs.statSync(path.join(outbox, a)).mtimeMs - fs.statSync(path.join(outbox, b)).mtimeMs);
  return files.length ? (JSON.parse(fs.readFileSync(path.join(outbox, files[files.length - 1]), 'utf8')) as { text?: string }) : {};
};

async function controllerChecks(): Promise<void> {
  const { default: User } = await import('../../models/User');
  const auth = await import('../../controllers/authController');
  const sess = await import('../../controllers/userSessionController');
  const stub = User as unknown as Record<string, unknown>;
  let current: Row | null = null;
  let created: Row | null = null;
  stub.findOne = () => ({ select: async () => current });
  stub.create = async (doc: Partial<Row>) => {
    created = { _id: '64b000000000000000000002', name: 'Sam', email: 'sam@cue.dev', provider: 'local', emailVerified: false, ...doc, save: async () => undefined };
    return created;
  };
  const body = { name: 'Sam', email: 'sam@cue.dev', password: 'Str0ngerPass', redirect: '/join/abc?role=producer' };

  await auth.signup({ body } as unknown as Request, fakeRes().res);
  const row = created as Row | null;
  t('signup keeps the redirect with the verification token', row?.emailVerificationRedirect === '/join/abc?role=producer' && Boolean(row?.emailVerificationToken));
  await auth.signup({ body: { ...body, redirect: '//evil.test' } } as unknown as Request, fakeRes().res);
  t('signup drops an unsafe redirect', (created as Row | null)?.emailVerificationRedirect === undefined);

  current = { _id: '64b000000000000000000003', name: 'Sam', email: 'sam@cue.dev', provider: 'local', emailVerified: true, save: async () => undefined };
  await auth.signup({ body } as unknown as Request, fakeRes().res);
  await new Promise((r) => setTimeout(r, 50));
  t('existing account email signs in back to the page', (lastMail().text ?? '').includes('/signin?redirect=%2Fjoin%2Fabc%3Frole%3Dproducer'));

  current = { _id: '64b000000000000000000004', name: 'Sam', email: 'sam@cue.dev', provider: 'local', emailVerified: false, emailVerificationRedirect: '/join/abc', save: async () => undefined };
  await sess.resendVerification({ body: { email: 'sam@cue.dev' } } as unknown as Request, fakeRes().res);
  t('a resent link keeps the stored redirect', current.emailVerificationRedirect === '/join/abc');

  const verifying = { _id: '64b000000000000000000005', name: 'Sam', email: 'sam@cue.dev', provider: 'local', emailVerified: false, emailVerificationToken: 'h', emailVerificationExpires: new Date(Date.now() + 60_000), emailVerificationRedirect: '/join/abc' };
  stub.findOne = () => ({ select: async () => verifying });
  stub.findOneAndUpdate = async () => ({ ...verifying, emailVerified: true, tokenVersion: 0 });
  const { default: RefreshToken } = await import('../../models/RefreshToken');
  (RefreshToken as unknown as Record<string, unknown>).create = async () => ({});
  // The email link goes through the two-step gate (services/twoStep/gate.ts): no factor, nothing to record here.
  const twoStep = await import('../../models/TwoFactor');
  (twoStep.TwoFactor as unknown as Record<string, unknown>).findOne = () => ({ select: () => ({ lean: async () => null }) });
  (twoStep.SignInEvent as unknown as Record<string, unknown>).exists = async () => null;
  (twoStep.SignInEvent as unknown as Record<string, unknown>).create = async () => ({});
  // The gate also asks whether the address's domain requires single sign-on (services/sso/policy.ts): it does not.
  const sso = await import('../../models/Sso');
  (sso.SsoDomain as unknown as Record<string, unknown>).findOne = () => ({ select: () => ({ lean: async () => null }) });
  // And whether the workspace's identity provider deactivated the account over SCIM (services/scim/deprovision.ts): it did not.
  const scim = await import('../../models/Scim');
  (scim.ScimUser as unknown as Record<string, unknown>).find = () => ({ select: () => ({ lean: async () => [] }) });
  const verified = fakeRes();
  await auth.verifyEmail({ params: { token: 'x'.repeat(43) }, body: {}, cookies: {} } as unknown as Request, verified.res);
  const data = verified.out.body.data as { redirect?: string } | undefined;
  t('verify answers the stored redirect', verified.out.status === 200 && data?.redirect === '/join/abc');
}

controllerChecks()
  .catch((error: unknown) => { failed++; process.stdout.write(`FAIL controller checks threw: ${(error as Error).message}\n`); })
  .finally(() => {
    fs.rmSync(outbox, { recursive: true, force: true });
    process.stdout.write(`return-path: ${passed} passed, ${failed} failed\n`);
    process.exit(failed ? 1 : 0);
  });
