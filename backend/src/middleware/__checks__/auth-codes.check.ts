// The 401s of `protect` say whether renewing the sign-in could help (frontend lib/auth/sessionRules.ts):
// nothing sent = 'signed-out' (no refresh call for a visitor), a stale or bad token = 'token-expired'
// (the browser renews with its refresh cookie, including a sign-in held only in the HTTP-only cookie).
//
//   run (from backend/):  npx tsx src/middleware/__checks__/auth-codes.check.ts
import dotenv from 'dotenv';
dotenv.config();
import type { NextFunction, Request, Response } from 'express';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean, detail?: unknown): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
};

interface Out { status: number; body: Record<string, unknown>; next: boolean }

async function run(req: Partial<Request>): Promise<Out> {
  const { protect } = await import('../authMiddleware');
  const out: Out = { status: 200, body: {}, next: false };
  const res = {
    status(n: number) { out.status = n; return res; },
    json(b: Record<string, unknown>) { out.body = b; return res; },
  } as unknown as Response;
  await protect({ headers: {}, cookies: {}, ...req } as Request, res, (() => { out.next = true; }) as NextFunction);
  return out;
}

async function main(): Promise<void> {
  const none = await run({});
  t('nothing sent: 401 signed-out', none.status === 401 && none.body.code === 'signed-out' && !none.next, none);
  const badCookie = await run({ cookies: { accessToken: 'not-a-jwt' } });
  t('stale access cookie: 401 token-expired', badCookie.status === 401 && badCookie.body.code === 'token-expired', badCookie);
  const badBearer = await run({ headers: { authorization: 'Bearer not-a-jwt' } });
  t('stale bearer: 401 token-expired', badBearer.status === 401 && badBearer.body.code === 'token-expired', badBearer);
  const { generateAccessToken } = await import('../../utils/jwt');
  const fake = { _id: '64b000000000000000000001', email: 'x@example.test', tokenVersion: 0 } as unknown as Parameters<typeof generateAccessToken>[0];
  const expired = generateAccessToken(fake, new Date());
  const [h, p, s] = expired.split('.');
  const tampered = `${h}.${Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url').toString()), exp: 1 })).toString('base64url')}.${s}`;
  const old = await run({ cookies: { accessToken: tampered } });
  t('expired access cookie: 401 token-expired', old.status === 401 && old.body.code === 'token-expired', old);
}

main()
  .catch((e: unknown) => { failed++; process.stdout.write(`FAIL crashed ${(e as Error).stack ?? String(e)}\n`); })
  .finally(() => {
    process.stdout.write(`${passed} passed, ${failed} failed\n`);
    process.exit(failed ? 1 : 0);
  });
