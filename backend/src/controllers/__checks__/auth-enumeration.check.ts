// Standalone check: the auth endpoints answer the same whether or not an account exists, and only the
// emails differ (controllers/authController.ts, passwordController.ts, userSessionController.ts).
//
//   run (from backend/):  npx tsx src/controllers/__checks__/auth-enumeration.check.ts
//
// Needs nothing running: the User model's lookups are replaced with in-memory stubs and every email goes to a
// temporary outbox (EMAIL_MODE=outbox is forced before anything loads, so nothing can be sent).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Request, Response } from 'express';

const outbox = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-auth-check-'));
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

interface Row { _id: string; name: string; email: string; provider: string; emailVerified: boolean; password?: string; save: () => Promise<void>; comparePassword: (p: string) => Promise<boolean> }

const row = (o: Partial<Row>): Row => ({
  _id: '64b000000000000000000001', name: 'Sam', email: 'sam@cue.dev', provider: 'local', emailVerified: true,
  save: async () => undefined, comparePassword: async () => false, ...o,
});

interface Answer { status: number; body: { success?: boolean; message?: string } }

function fakeRes(): { res: Response; out: Answer } {
  const out: Answer = { status: 200, body: {} };
  const res = {
    status(code: number) { out.status = code; return res; },
    json(body: Answer['body']) { out.body = body; return res; },
    cookie() { return res; },
    clearCookie() { return res; },
  };
  return { res: res as unknown as Response, out };
}

const req = (body: Record<string, unknown>) => ({ body, params: {}, cookies: {} }) as unknown as Request;
const mails = () => fs.readdirSync(outbox).filter((f) => f.endsWith('.json')).length;
const same = (x: Answer, y: Answer) => x.status === y.status && JSON.stringify(x.body) === JSON.stringify(y.body);

async function main(): Promise<void> {
  const { default: User } = await import('../../models/User');
  const auth = await import('../authController');
  const pw = await import('../passwordController');
  const sess = await import('../userSessionController');

  let current: Row | null = null;
  const stub = User as unknown as Record<string, unknown>;
  stub.findOne = () => ({ select: async () => current });
  stub.updateOne = async () => ({ acknowledged: true });
  stub.create = async (doc: Partial<Row>) => row({ ...doc, emailVerified: false });

  async function call(handler: (q: Request, r: Response) => Promise<unknown>, body: Record<string, unknown>, account: Row | null): Promise<{ answer: Answer; mailed: number }> {
    current = account;
    const before = mails();
    const { res, out } = fakeRes();
    await handler(req(body), res);
    await new Promise((r) => setTimeout(r, 30));
    return { answer: out, mailed: mails() - before };
  }

  const signupBody = { name: 'Sam', email: 'sam@cue.dev', password: 'Str0ngerPass' };
  const sNew = await call(auth.signup, signupBody, null);
  const sVerified = await call(auth.signup, signupBody, row({}));
  const sUnverified = await call(auth.signup, signupBody, row({ emailVerified: false }));
  const sGoogle = await call(auth.signup, signupBody, row({ provider: 'google' }));
  t('signup: new address answers 201', sNew.answer.status === 201);
  t('signup: existing verified answers the same', same(sNew.answer, sVerified.answer));
  t('signup: existing unverified answers the same', same(sNew.answer, sUnverified.answer));
  t('signup: existing google answers the same', same(sNew.answer, sGoogle.answer));
  t('signup: each case sends exactly one email', [sNew, sVerified, sUnverified, sGoogle].every((x) => x.mailed === 1));
  const reserved = await call(auth.signup, { ...signupBody, email: 'guest-1@guest.cue.invalid' }, null);
  t('signup: reserved guest address refused', reserved.answer.status === 400 && reserved.mailed === 0);

  const signinBody = { email: 'sam@cue.dev', password: 'Wr0ngPassword' };
  const iNone = await call(auth.signin, signinBody, null);
  const iWrong = await call(auth.signin, signinBody, row({ password: 'hash' }));
  const iGoogle = await call(auth.signin, signinBody, row({ provider: 'google', password: undefined }));
  const iGuest = await call(auth.signin, signinBody, row({ provider: 'guest', password: undefined }));
  t('signin: no account is 401', iNone.answer.status === 401);
  t('signin: wrong password answers the same', same(iNone.answer, iWrong.answer));
  t('signin: google-only account answers the same', same(iNone.answer, iGoogle.answer));
  t('signin: guest account answers the same', same(iNone.answer, iGuest.answer));
  const iUnverified = await call(auth.signin, signinBody, row({ password: 'hash', emailVerified: false }));
  t('signin: unverified with a WRONG password still looks like any failure', same(iNone.answer, iUnverified.answer));

  const fBody = { email: 'sam@cue.dev' };
  const fNone = await call(pw.forgotPassword, fBody, null);
  const fLocal = await call(pw.forgotPassword, fBody, row({ password: 'hash' }));
  const fGoogle = await call(pw.forgotPassword, fBody, row({ provider: 'google', password: undefined }));
  const fGuest = await call(pw.forgotPassword, fBody, row({ provider: 'guest' }));
  t('forgot: same answer for none / local / google / guest', [fLocal, fGoogle, fGuest].every((x) => same(fNone.answer, x.answer)));
  t('forgot: only the password account is emailed', fNone.mailed === 0 && fLocal.mailed === 1 && fGoogle.mailed === 0 && fGuest.mailed === 0);
  const fLinked = await call(pw.forgotPassword, fBody, row({ provider: 'google', password: 'hash' }));
  t('forgot: a google-linked account that kept its password still gets a link', fLinked.mailed === 1 && same(fNone.answer, fLinked.answer));

  const rNone = await call(sess.resendVerification, fBody, null);
  const rVerified = await call(sess.resendVerification, fBody, row({}));
  const rPending = await call(sess.resendVerification, fBody, row({ emailVerified: false }));
  t('resend: same answer for none / verified / pending', same(rNone.answer, rVerified.answer) && same(rNone.answer, rPending.answer));
  t('resend: only the pending account is emailed', rNone.mailed === 0 && rVerified.mailed === 0 && rPending.mailed === 1);
}

main()
  .catch((error: unknown) => { failed++; process.stdout.write(`FAIL threw ${(error as Error).stack ?? String(error)}\n`); })
  .finally(() => {
    fs.rmSync(outbox, { recursive: true, force: true });
    process.stdout.write(`auth-enumeration: ${passed} passed, ${failed} failed\n`);
    process.exit(failed ? 1 : 0);
  });
