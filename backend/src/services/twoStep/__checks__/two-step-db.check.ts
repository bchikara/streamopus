/**
 * Two-step sign-in through the real routes (routes/authRoutes.ts,
 * routes/adminRoutes.ts, routes/workspaceRoutes.ts), a real Mongo and a
 * throwaway Redis:
 *   - setup needs a code from the app; turning on returns 10 recovery codes
 *     once and signs every other device out;
 *   - password sign-in then waits for a code: no sign-in cookie before it;
 *     a wrong code, a replayed code, a used recovery code are refused; a
 *     recovery code works once and emails the person;
 *   - 5 wrong codes end the waiting sign-in, the 6th is 429;
 *   - "Remember this device" skips the code on that browser only;
 *   - the email link asks for the code too;
 *   - recent sign-ins list and sign one out; a new device is emailed;
 *   - "Require two-step for all members": only someone with two-step can turn
 *     it on; a member without it loses the team's work until they turn it on;
 *     two-step cannot be turned off while required;
 *   - staff reset needs a note, is audited, removes the factor and emails.
 *
 *   run:   npx tsx src/services/twoStep/__checks__/two-step-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI's server) and redis-server (a throwaway one).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import mongoose from 'mongoose';
import { check, finish, freePort, request, throwawayRedis, type Answer } from '../../publicApi/__checks__/harness';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { base32Decode, totpAt } from '../../../utils/totp';

const STAFF = new mongoose.Types.ObjectId();
const OUTBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-2fa-outbox-'));
process.env.SUPPORT_STAFF_IDS = String(STAFF);
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = OUTBOX;

type Id = mongoose.Types.ObjectId;
const PASSWORD = 'CheckPass123!';
const EMAIL = 'two@example.test';
let port = 0;

/** A cookie jar per "browser". */
class Browser {
  jar = new Map<string, string>();
  take(a: Answer): Answer {
    for (const c of ([] as string[]).concat(a.headers['set-cookie'] ?? [])) {
      const [pair] = c.split(';');
      const [k, ...v] = pair.split('=');
      const val = v.join('=');
      if (!val || /expires=Thu, 01 Jan 1970/i.test(c)) this.jar.delete(k); else this.jar.set(k, val);
    }
    return a;
  }
  get cookie(): string { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  async call(method: string, p: string, opts: { token?: string; body?: unknown } = {}): Promise<Answer> {
    const headers: Record<string, string> = { Connection: 'close', 'user-agent': 'Mozilla/5.0 (Macintosh) Chrome/131.0 Safari/537.36' };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    if (this.jar.size) headers.Cookie = this.cookie;
    return this.take(await request(port, method, p, { headers, body: opts.body }));
  }
}

const mails = (kind: string, to: string): number => fs.readdirSync(OUTBOX).filter((f) => {
  const m = JSON.parse(fs.readFileSync(path.join(OUTBOX, f), 'utf8')) as { to?: string; kind?: string };
  return m.to === to && m.kind === kind;
}).length;
const until = async (fn: () => boolean, ms = 3000): Promise<boolean> => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 50)); } return fn(); };
const tokenOf = (a: Answer): string => String((a.body.data as { accessToken?: string } | undefined)?.accessToken ?? a.body.accessToken ?? '');
const code = (secret: string, offsetSteps = 0, from = Date.now()): string => totpAt(base32Decode(secret) as Buffer, from + offsetSteps * 30_000);
interface On { secret: string; codes: string[]; token: string; enableCode: string; enableAt: number }

async function signIn(b: Browser, email = EMAIL): Promise<Answer> {
  return b.call('POST', '/api/auth/signin', { body: { email, password: PASSWORD } });
}

async function turnOn(): Promise<On> {
  const b = new Browser();
  const first = await signIn(b);
  check(first.status === 200 && Boolean(tokenOf(first)), 'off: password sign-in goes straight in', first.status);
  const old = tokenOf(first);
  const other = new Browser();
  const otherToken = tokenOf(await signIn(other));
  const setup = await b.call('POST', '/api/auth/two-step/setup', { token: old, body: {} });
  const secret = String(setup.body.secret ?? '');
  check(setup.status === 200 && secret.length === 32 && String(setup.body.uri).startsWith('otpauth://totp/Cue:'), 'setup: secret and otpauth link', setup.body);
  const wrong = await b.call('POST', '/api/auth/two-step/enable', { token: old, body: { code: '000000' } });
  check(wrong.status === 400 && wrong.body.code === 'wrong-code', 'setup: a wrong code does not turn it on', wrong.body);
  const enableAt = Date.now();
  const enableCode = code(secret, 0, enableAt);
  const on = await b.call('POST', '/api/auth/two-step/enable', { token: old, body: { code: enableCode } });
  const codes = (on.body.recoveryCodes ?? []) as string[];
  check(on.status === 200 && codes.length === 10, 'setup: on, with 10 recovery codes', on.body);
  check((await other.call('GET', '/api/auth/me', { token: otherToken })).status === 401, 'setup: another device is signed out');
  check((await other.call('POST', '/api/auth/refresh')).status === 401, 'setup: its refresh token is gone too');
  const token = tokenOf(on);
  check((await b.call('GET', '/api/auth/me', { token })).status === 200, 'setup: this browser stays signed in');
  check(await until(() => mails('two_step_changed', EMAIL) >= 1), 'setup: emailed');
  const again = await b.call('GET', '/api/auth/two-step', { token });
  check((again.body.twoStep as { enabled?: boolean; recoveryLeft?: number }).enabled === true && (again.body.twoStep as { recoveryLeft?: number }).recoveryLeft === 10, 'status: on, 10 codes left', again.body);
  return { secret, codes, token, enableCode, enableAt };
}

async function signInWithCode(s: On): Promise<void> {
  const b = new Browser();
  const first = await signIn(b);
  check(first.status === 200 && first.body.twoStep === true && !tokenOf(first), 'sign-in: waits for a code, no token yet', first.body);
  check(!b.jar.has('accessToken') && !b.jar.has('refreshToken') && b.jar.has('cue_2fa'), 'sign-in: no sign-in cookie before the code');
  check((await new Browser().call('POST', '/api/auth/two-step/verify', { body: { code: code(s.secret) } })).body.code === 'expired', 'verify: another browser has no waiting sign-in');
  check((await b.call('POST', '/api/auth/two-step/verify', { body: { code: '123456' } })).body.code === 'wrong-code', 'verify: a wrong code');
  const replay = await b.call('POST', '/api/auth/two-step/verify', { body: { code: s.enableCode } });
  check(replay.status === 401, 'verify: the code used to turn it on cannot be used again (same step)', replay.body);
  const next = code(s.secret, 1, s.enableAt);
  const ok = await b.call('POST', '/api/auth/two-step/verify', { body: { code: next } });
  check(ok.status === 200 && Boolean(tokenOf(ok)) && b.jar.has('refreshToken'), 'verify: the next code signs in', ok.body);
  const b2 = new Browser();
  await signIn(b2);
  check((await b2.call('POST', '/api/auth/two-step/verify', { body: { code: next } })).status === 401, 'verify: a used code is refused on the next sign-in');
  const rec = await b2.call('POST', '/api/auth/two-step/verify', { body: { code: s.codes[0].toUpperCase() } });
  check(rec.status === 200 && (rec.body.data as { recoveryLeft?: number }).recoveryLeft === 9, 'recovery: a recovery code signs in, 9 left', rec.body);
  check(await until(() => mails('two_step_changed', EMAIL) >= 2), 'recovery: emailed');
  const b3 = new Browser();
  await signIn(b3);
  check((await b3.call('POST', '/api/auth/two-step/verify', { body: { code: s.codes[0] } })).status === 401, 'recovery: a used recovery code is refused');
}

async function limits(s: { secret: string }): Promise<void> {
  const b = new Browser();
  await signIn(b);
  const answers: number[] = [];
  for (let i = 0; i < 6; i++) answers.push((await b.call('POST', '/api/auth/two-step/verify', { body: { code: '999999' } })).status);
  check(answers.slice(0, 5).every((x) => x === 401) && answers[5] === 429, 'limit: 5 wrong codes, then 429', answers);
  check((await b.call('POST', '/api/auth/two-step/verify', { body: { code: code(s.secret, 1) } })).status === 429, 'limit: even a right code waits');
}

async function remember(s: On): Promise<string> {
  const { TwoFactor, TrustedDevice } = await import('../../../models/TwoFactor');
  const User = (await import('../../../models/User')).default;
  await TwoFactor.updateOne({}, { $set: { lastStep: null } });
  const b = new Browser();
  await signIn(b);
  const ok = await b.call('POST', '/api/auth/two-step/verify', { body: { code: code(s.secret), rememberDevice: true } });
  check(ok.status === 200 && b.jar.has('cue_2fa_trust'), 'remember: the device is remembered', ok.body);
  b.jar.delete('accessToken'); b.jar.delete('refreshToken');
  const next = await signIn(b);
  check(next.status === 200 && Boolean(tokenOf(next)), 'remember: no code on that device', next.body);
  const fresh = new Browser();
  check((await signIn(fresh)).body.twoStep === true, 'remember: another device still asks');
  // Security review: a remembered device ends with every sign-in (sign out everywhere, password reset, suspension...).
  check((await b.call('POST', '/api/auth/logout-everywhere', { token: tokenOf(next) })).status === 200, 'remember: sign out everywhere');
  check(!(await TrustedDevice.exists({})), 'remember: sign out everywhere forgets remembered devices');
  b.jar.delete('accessToken'); b.jar.delete('refreshToken');
  check((await signIn(b)).body.twoStep === true, 'remember: after sign out everywhere the device is asked again');
  const again = await b.call('POST', '/api/auth/two-step/verify', { body: { code: code(s.secret, 1), rememberDevice: true } });
  check(again.status === 200 && b.jar.has('cue_2fa_trust'), 'remember: remembered again', again.body);
  await User.updateOne({ email: EMAIL }, { $inc: { tokenVersion: 1 } });
  b.jar.delete('accessToken'); b.jar.delete('refreshToken');
  check((await signIn(b)).body.twoStep === true, 'remember: a device remembered under an older token version is asked again');
  const rec = await b.call('POST', '/api/auth/two-step/verify', { body: { code: s.codes[1] } });
  check(rec.status === 200, 'remember: finished with a recovery code', rec.body);
  return tokenOf(rec);
}

/** Security review: turning "Ask after Google or GitHub" off lowers protection, so it needs a code and is emailed. */
async function alwaysAsk(s: On, token: string): Promise<void> {
  const b = new Browser();
  const on = await b.call('PATCH', '/api/auth/two-step', { token, body: { alwaysAsk: true } });
  check(on.status === 200 && (on.body.twoStep as { alwaysAsk?: boolean }).alwaysAsk === true, 'always ask: on without a code', on.body);
  const before = mails('two_step_changed', EMAIL);
  const bare = await b.call('PATCH', '/api/auth/two-step', { token, body: { alwaysAsk: false } });
  check(bare.status === 400 && bare.body.code === 'wrong-code', 'always ask: off without a code is refused', bare.body);
  const off = await b.call('PATCH', '/api/auth/two-step', { token, body: { alwaysAsk: false, code: s.codes[2] } });
  check(off.status === 200 && (off.body.twoStep as { alwaysAsk?: boolean }).alwaysAsk === false, 'always ask: off with a code', off.body);
  check(await until(() => mails('two_step_changed', EMAIL) > before), 'always ask: turning it off is emailed');
}

async function emailLink(userId: Id): Promise<void> {
  const User = (await import('../../../models/User')).default;
  const { hashOneTimeToken } = await import('../../../utils/oneTimeToken');
  await User.updateOne({ _id: userId }, { $set: { emailVerified: false, emailVerificationToken: hashOneTimeToken('link-token-123456789012345'), emailVerificationExpires: new Date(Date.now() + 3600_000) } });
  const b = new Browser();
  const r = await b.call('GET', '/api/auth/verify-email/link-token-123456789012345');
  check(r.status === 200 && r.body.twoStep === true && !b.jar.has('refreshToken'), 'email link: asks for the code', r.body);
}

async function signIns(token: string): Promise<void> {
  const b = new Browser();
  const list = await b.call('GET', '/api/auth/sign-ins', { token });
  const rows = (list.body.signIns ?? []) as Array<{ id: string; device: string; active: boolean; twoStep: boolean }>;
  check(list.status === 200 && rows.length >= 4 && rows[0].device === 'Chrome on macOS', 'sign-ins: listed with a device label', rows.slice(0, 2));
  check(rows.some((r) => r.twoStep), 'sign-ins: marks the ones finished with a code');
  check(await until(() => mails('new_sign_in', EMAIL) >= 1), 'sign-ins: a new device is emailed');
  const active = rows.find((r) => r.active);
  const end = await b.call('DELETE', `/api/auth/sign-ins/${active?.id}`, { token });
  check(end.status === 200, 'sign-ins: one signed out', end.body);
  const after = ((await b.call('GET', '/api/auth/sign-ins', { token })).body.signIns ?? []) as Array<{ id: string; active: boolean }>;
  check(after.find((r) => r.id === active?.id)?.active === false, 'sign-ins: that one shows as signed out');
  check((await b.call('DELETE', `/api/auth/sign-ins/${String(new mongoose.Types.ObjectId())}`, { token })).status === 404, 'sign-ins: an unknown one 404');
}

async function teamRule(owner: Id, ownerToken: string): Promise<void> {
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { Project } = await import('../../../models/Project');
  const { generateAccessToken } = await import('../../../utils/jwt');
  const member = await User.create({ email: 'member@example.test', name: 'Mem', password: PASSWORD, provider: 'local', emailVerified: true });
  const plain = await User.create({ email: 'plain@example.test', name: 'Plain', password: PASSWORD, provider: 'local', emailVerified: true });
  const ws = await Workspace.create({ name: 'Team', ownerId: owner, members: [{ userId: owner, role: 'owner' }, { userId: member._id, role: 'editor' }, { userId: plain._id, role: 'admin' }] });
  const proj = await Project.create({ userId: owner, workspaceId: ws._id, name: 'Team show' });
  const mt = generateAccessToken(member);
  const b = new Browser();
  await User.updateOne({ _id: member._id }, { $set: { currentWorkspaceId: ws._id } });
  const { createKey } = await import('../../developer/apiKeys');
  const key = await createKey(String(member._id), { name: 'member key', scopes: ['shows:read'] });
  check((await b.call('GET', '/api/v1/me', { token: key.secret })).status === 200, 'rule: the member API key works before');
  check((await b.call('GET', `/api/projects/${proj._id}/activity`, { token: mt })).status === 200, 'rule: the member opens the team show before');
  const refused = await b.call('PATCH', `/api/workspaces/${ws._id}/settings`, { token: generateAccessToken(plain), body: { requireTwoStep: true } });
  check(refused.status === 409 && refused.body.code === 'two-step-first', 'rule: an admin without two-step cannot require it', refused.body);
  const on = await b.call('PATCH', `/api/workspaces/${ws._id}/settings`, { token: ownerToken, body: { requireTwoStep: true } });
  check(on.status === 200 && (on.body.settings as { requireTwoStep?: boolean }).requireTwoStep === true, 'rule: the owner turns it on', on.body);
  check((await b.call('GET', `/api/projects/${proj._id}/activity`, { token: mt })).status >= 403, 'rule: the member without two-step is shut out');
  // Security review: one shared role rule (services/workspaceAccess.ts workspaceRole) on every path.
  check((await b.call('GET', '/api/v1/me', { token: key.secret })).status === 401, 'rule: the member API key stops too');
  const ctx = await b.call('GET', `/api/workspaces/${ws._id}/members`, { token: mt });
  check(ctx.status === 403 && ctx.body.code === 'two-step-required', 'rule: workspace settings refuse the member (memberContext)', ctx.body);
  check((await b.call('POST', `/api/workspaces/${ws._id}/switch`, { token: mt })).status === 200, 'rule: picking it in the switcher is allowed (allow-list)');
  const { revokeKey } = await import('../../developer/apiKeys');
  check(await revokeKey(String(member._id), String(key.key.id)).then(() => false, () => true), 'rule: the member cannot manage keys there either');
  const me = await b.call('GET', '/api/auth/me', { token: mt });
  const reqBy = ((me.body.data as { user?: { twoStep?: { requiredBy?: Array<{ name: string }> } } }).user?.twoStep?.requiredBy ?? []);
  check(reqBy.some((w) => w.name === 'Team'), 'rule: /me names the workspace that requires it', me.body);
  const members = await b.call('GET', `/api/workspaces/${ws._id}/members`, { token: ownerToken });
  check(((members.body.withoutTwoStep ?? []) as string[]).includes(String(member._id)), 'rule: owners see who has not set it up');
  const off = await b.call('POST', '/api/auth/two-step/disable', { token: ownerToken, body: { code: '000000' } });
  check(off.status === 409 && off.body.code === 'required', 'rule: cannot turn two-step off while a workspace requires it', off.body);
  await Workspace.updateOne({ _id: ws._id }, { $set: { 'settings.requireTwoStep': false } });
}

async function staffReset(owner: Id): Promise<void> {
  const User = (await import('../../../models/User')).default;
  const { generateAccessToken } = await import('../../../utils/jwt');
  const staff = await User.create({ _id: STAFF, email: 'staff@example.test', name: 'Staff', password: PASSWORD, provider: 'local', emailVerified: true });
  const st = generateAccessToken(staff);
  const b = new Browser();
  check((await b.call('POST', `/api/admin/users/${owner}/reset-two-step`, { token: st, body: {} })).status === 400, 'reset: needs a note');
  const r = await b.call('POST', `/api/admin/users/${owner}/reset-two-step`, { token: st, body: { note: 'ID checked on call' } });
  check(r.status === 200 && r.body.hadTwoStep === true, 'reset: done', r.body);
  const { StaffAudit } = await import('../../../models/StaffAudit');
  check(Boolean(await StaffAudit.exists({ action: 'account.reset-two-step', actorId: STAFF })), 'reset: audit-logged');
  check(await until(() => mails('two_step_changed', EMAIL) >= 3), 'reset: emailed');
  await resetLimits();
  const after = await signIn(new Browser());
  check(after.status === 200 && Boolean(tokenOf(after)), 'reset: password alone signs in again', after.body);
}

/**
 * The run signs in to one mailbox more often than signinLimiter allows in 15
 * minutes (10), so each flow starts with the throwaway Redis's counts cleared.
 * The limiter counts from the first request (in memory until its Redis is
 * connected, middleware/rateLimitStore.ts); main() waits for that connection
 * first, so every count is in Redis and a flush clears it.
 */
async function resetLimits(): Promise<void> {
  const Redis = (await import('ioredis')).default;
  const r = new Redis({ host: '127.0.0.1', port: Number(process.env.REDIS_PORT) });
  await r.flushall();
  r.disconnect();
}

async function app(): Promise<Server> {
  const express = (await import('express')).default;
  const a = express();
  a.set('trust proxy', false);
  a.use(express.json());
  a.use((await import('cookie-parser')).default());
  a.use('/api/auth', (await import('../../../routes/authRoutes')).default);
  a.use('/api/admin', (await import('../../../routes/adminRoutes')).default);
  a.use('/api/workspaces', (await import('../../../routes/workspaceRoutes')).default);
  a.use('/api/projects', (await import('../../../routes/projectRoutes')).default);
  a.use('/api/v1', (await import('../../../routes/v1Routes')).default);
  port = await freePort();
  return new Promise((r) => { const s = a.listen(port, '127.0.0.1', () => r(s)); });
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  process.env.MONGODB_URI = await openCheckDb('two-step');
  const server = await app();
  try {
    const User = (await import('../../../models/User')).default;
    const owner = await User.create({ email: EMAIL, name: 'Two Step', password: PASSWORD, provider: 'local', emailVerified: true });
    const { rateLimitStoreReady } = await import('../../../middleware/rateLimitStore');
    check(await rateLimitStoreReady(10_000), 'the rate-limit store reached its Redis');
    const s = await turnOn();
    await signInWithCode(s);
    await limits(s);
    await resetLimits();
    const token = await remember(s);
    await resetLimits();
    await alwaysAsk(s, token);
    await resetLimits();
    await signIns(token);
    await resetLimits();
    await teamRule(owner._id as Id, token);
    await resetLimits();
    await emailLink(owner._id as Id);
    await User.updateOne({ _id: owner._id }, { $set: { emailVerified: true } });
    await staffReset(owner._id as Id);
  } catch (e) {
    check(false, 'crashed', (e as Error).stack);
  } finally {
    server.close();
    await closeCheckDb();
    redis.kill();
    fs.rmSync(OUTBOX, { recursive: true, force: true });
  }
  finish();
}

void main();
