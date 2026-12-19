/**
 * Workspace audit log and single sign-on through the real routes
 * (routes/workspaceRoutes.ts, routes/authRoutes.ts), a real Mongo, a
 * throwaway Redis, the in-process fake OpenID provider and fake DNS:
 *   - audit: a role change is an audit line with country and device; only
 *     owners and admins read it; members' Activity leaves sign-ins out; the
 *     plan window hides older lines; the CSV has the line and the export is
 *     itself audited; there is no route to change or delete a line, and the
 *     model will not change who/what/when;
 *   - SSO settings: admins read, only the owner writes; turning on needs a
 *     passed test and a verified domain; shared domains refused; the TXT
 *     record must match;
 *   - sign-in: a new person on the verified domain signs in through the fake
 *     provider and lands in the workspace with the default role; every
 *     broken token (nonce, audience, issuer, expired, signature, alg none),
 *     a missing or other browser's cookie and a replayed state are refused;
 *     an address on a domain the workspace did not verify is never linked or
 *     made (account takeover); an unverified matching account loses its password;
 *   - two-step: asked after SSO by default; skipped when the policy trusts
 *     the provider and it did MFA;
 *   - require SSO: password sign-in refused for the domain, other sign-ins
 *     ended, the owner's break-glass password still works; both audited;
 *     the sweep pages past one batch (lowered to 3) and ends every non-SSO
 *     family; SSO sign-ins and the owner's still renew; a non-SSO sign-in
 *     the sweep missed is refused at refresh (and on the two-tab grace path);
 *     two-step enable never takes the SSO mark from another account's cookie.
 *
 *   run:   npx tsx src/services/sso/__checks__/sso-audit-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI's server) and redis-server (a throwaway one).
 */
import crypto from 'node:crypto';
import type { Server } from 'node:http';
import mongoose from 'mongoose';
import { check, finish, freePort, request, throwawayRedis, type Answer } from '../../publicApi/__checks__/harness';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { base32Decode, totpAt } from '../../../utils/totp';

process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';
process.env.SSO_FAKE_IDP = 'true';
process.env.SSO_FAKE_DNS = 'true';
process.env.FRONTEND_URL = 'http://localhost:3000';
process.env.USAGE_ENFORCE = 'false';

type Id = mongoose.Types.ObjectId;
const PASSWORD = 'CheckPass123!';
const UA = 'Mozilla/5.0 (Macintosh) Chrome/131.0 Safari/537.36';
let port = 0;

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
  async call(method: string, p: string, opts: { token?: string; body?: unknown; country?: string } = {}): Promise<Answer> {
    const headers: Record<string, string> = { Connection: 'close', 'user-agent': UA, ...(opts.country ? { 'cf-ipcountry': opts.country } : {}) };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    // Node's client sends a DELETE body without a length unless told, which the server reads as a bad request.
    if (opts.body !== undefined) headers['Content-Length'] = String(Buffer.byteLength(JSON.stringify(opts.body)));
    if (this.jar.size) headers.Cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ');
    return this.take(await request(port, method, p, { headers, body: opts.body }));
  }
}

const tokenOf = (a: Answer): string => String((a.body.data as { accessToken?: string } | undefined)?.accessToken ?? a.body.accessToken ?? '');
const signIn = (b: Browser, email: string) => b.call('POST', '/api/auth/signin', { body: { email, password: PASSWORD } });
const fakeNext = (body: Record<string, unknown>) => request(port, 'POST', '/api/dev/fake-oidc/next', { body });

/** Follows the provider: returns the code and state it sends back to the app's callback page. */
async function throughProvider(url: string): Promise<{ code: string; state: string }> {
  const u = new URL(url);
  const a = await request(port, 'GET', `${u.pathname}${u.search}`);
  const back = new URL(String(a.headers.location ?? 'http://x/'));
  return { code: back.searchParams.get('code') ?? '', state: back.searchParams.get('state') ?? '' };
}

async function ssoSignIn(b: Browser, email: string, next: Record<string, unknown> = {}, token?: string): Promise<Answer> {
  const start = await b.call('POST', '/api/auth/sso/start', { body: { email } });
  if (start.status !== 200) return start;
  await fakeNext({ email, ...next });
  const r = await throughProvider(String(start.body.url));
  return b.call('POST', '/api/auth/sso/callback', { body: r, token });
}

interface World { owner: Id; ownerToken: string; admin: Id; adminToken: string; editor: Id; editorToken: string; ws: Id }

async function world(): Promise<World> {
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const mk = (email: string, name: string) => User.create({ email, name, password: PASSWORD, provider: 'local', emailVerified: true });
  const [o, a, e] = await Promise.all([mk('owner@acme.io', 'Olive Owner'), mk('admin@acme.io', 'Ada Admin'), mk('ed@acme.io', 'Ed Editor')]);
  const ws = await Workspace.create({ name: 'Acme', ownerId: o._id, members: [{ userId: o._id, role: 'owner' }, { userId: a._id, role: 'admin' }, { userId: e._id, role: 'editor' }] });
  await User.updateMany({ _id: { $in: [o._id, a._id, e._id] } }, { $set: { currentWorkspaceId: ws._id } });
  const t = async (email: string) => tokenOf(await signIn(new Browser(), email));
  return { owner: o._id as Id, ownerToken: await t('owner@acme.io'), admin: a._id as Id, adminToken: await t('admin@acme.io'), editor: e._id as Id, editorToken: await t('ed@acme.io'), ws: ws._id as Id };
}

const settle = () => new Promise((r) => setTimeout(r, 300));

async function audit(w: World): Promise<void> {
  const b = new Browser();
  const ch = await b.call('PATCH', `/api/workspaces/${w.ws}/members/${w.editor}`, { token: w.ownerToken, body: { role: 'viewer' }, country: 'DE' });
  check(ch.status === 200, 'audit: owner changes a role', ch.body);
  await settle();
  const log = await b.call('GET', `/api/workspaces/${w.ws}/audit?type=member`, { token: w.adminToken });
  const entries = (log.body.entries ?? []) as Array<{ action: string; from?: { country: string | null; device: string }; detail?: string }>;
  const line = entries.find((e) => e.action === 'member.role_changed');
  check(log.status === 200 && Boolean(line), 'audit: an admin sees the role change', log.body);
  check(line?.from?.country === 'DE' && line?.from?.device === 'Chrome on macOS', 'audit: from where (country, device)', line);
  check(log.body.days === 14, 'audit: the plan window (trial owner: 14 days) is said', log.body.days);
  check((await b.call('GET', `/api/workspaces/${w.ws}/audit`, { token: w.editorToken })).status === 403, 'audit: a viewer/editor cannot read it');
  const outsider = tokenOf(await signIn(new Browser(), 'admin@acme.io'));
  check(Boolean(outsider), 'audit: second sign-in works');
  const all = await b.call('GET', `/api/workspaces/${w.ws}/audit?type=security`, { token: w.ownerToken });
  check(((all.body.entries ?? []) as Array<{ action: string }>).some((e) => e.action === 'account.signed_in'), 'audit: sign-ins are in the audit log', all.body);
  const act = await b.call('GET', `/api/workspaces/${w.ws}/activity`, { token: w.ownerToken });
  check(!((act.body.entries ?? []) as Array<{ action: string }>).some((e) => e.action === 'account.signed_in'), 'audit: members\' Activity leaves sign-ins out');
  const { Activity } = await import('../../../models/Activity');
  const old = new Date(Date.now() - 16 * 86_400_000);
  await Activity.collection.insertOne({ workspaceId: w.ws, actorId: w.owner, action: 'show.created', target: { kind: 'show', id: 'old', name: 'Old show' }, count: 1, at: old, lastAt: old });
  const win = await b.call('GET', `/api/workspaces/${w.ws}/audit?type=show`, { token: w.ownerToken });
  check(!((win.body.entries ?? []) as Array<{ target: { name: string } }>).some((e) => e.target.name === 'Old show'), 'audit: older than the plan window is hidden');
  const csv = await request(port, 'GET', `/api/workspaces/${w.ws}/audit.csv?type=member`, { headers: { Authorization: `Bearer ${w.adminToken}` } });
  const text = String(csv.body.raw ?? '');
  check(csv.status === 200 && /text\/csv/.test(String(csv.headers['content-type'])) && text.includes('member.role_changed') && text.includes('Chrome on macOS'), 'audit: CSV export has the line', csv.status);
  await settle();
  check(Boolean(await Activity.exists({ workspaceId: w.ws, action: 'audit.exported' })), 'audit: the export is audited');
  const row = await Activity.findOne({ workspaceId: w.ws, action: 'member.role_changed' });
  for (const m of ['PATCH', 'DELETE', 'PUT']) {
    const r = await b.call(m, `/api/workspaces/${w.ws}/audit/${String(row?._id)}`, { token: w.ownerToken, ...(m === 'DELETE' ? {} : { body: {} }) });
    check(r.status === 404, `audit: no ${m} route for a line`, r.status);
  }
  if (row) { row.set('action', 'show.created'); row.set('at', new Date(0)); await row.save(); }
  const after = await Activity.findById(row?._id).lean<{ action: string; at: Date }>();
  check(after?.action === 'member.role_changed' && after.at.getTime() > 0, 'audit: who/what/when cannot be changed (immutable)');
}

async function settings(w: World): Promise<void> {
  const b = new Browser();
  const base = `/api/workspaces/${w.ws}/sso`;
  const body = { provider: 'oidc', issuer: 'https://fake-idp.cue.test', clientId: 'cue-fake-client', clientSecret: 'cue-fake-secret', defaultRole: 'editor', mfaPolicy: 'ask' };
  check((await b.call('GET', base, { token: w.adminToken })).status === 200, 'sso: an admin can read');
  check((await b.call('PUT', base, { token: w.adminToken, body })).status === 403, 'sso: an admin cannot change it');
  check((await b.call('GET', base, { token: w.editorToken })).status === 403, 'sso: an editor cannot read it');
  const bad = await b.call('PUT', base, { token: w.ownerToken, body: { ...body, issuer: 'http://fake-idp.cue.test' } });
  check(bad.status === 400, 'sso: http issuer refused', bad.body);
  const put = await b.call('PUT', base, { token: w.ownerToken, body });
  check(put.status === 200 && (put.body.sso as { connection?: { enabled: boolean } }).connection?.enabled === false, 'sso: owner saves the connection', put.body);
  check(!JSON.stringify(put.body).includes('cue-fake-secret'), 'sso: the secret never comes back');
  const early = await b.call('POST', `${base}/enabled`, { token: w.ownerToken, body: { on: true } });
  check(early.status === 409 && early.body.code === 'test-first', 'sso: cannot turn on before a test', early.body);
  check((await b.call('POST', `${base}/domains`, { token: w.ownerToken, body: { domain: 'gmail.com' } })).status === 400, 'sso: gmail.com cannot be claimed');
  const add = await b.call('POST', `${base}/domains`, { token: w.ownerToken, body: { domain: 'acme.io' } });
  const dom = ((add.body.sso as { domains?: Array<{ id: string; txt: { name: string; value: string } }> }).domains ?? [])[0];
  check(add.status === 200 && dom?.txt.name === '_cue-verification.acme.io', 'sso: domain added with its TXT record', add.body);
  const no = await b.call('POST', `${base}/domains/${dom.id}/verify`, { token: w.ownerToken });
  check(no.status === 409 && no.body.code === 'not-found', 'sso: no TXT record, not verified', no.body);
  await request(port, 'POST', '/api/dev/fake-dns', { body: { name: dom.txt.name, value: 'cue-verification=wrong' } });
  check((await b.call('POST', `${base}/domains/${dom.id}/verify`, { token: w.ownerToken })).status === 409, 'sso: a wrong TXT value does not verify');
  await request(port, 'POST', '/api/dev/fake-dns', { body: { name: dom.txt.name, value: dom.txt.value } });
  const ok = await b.call('POST', `${base}/domains/${dom.id}/verify`, { token: w.ownerToken });
  check(ok.status === 200 && ((ok.body.sso as { domains: Array<{ verified: boolean }> }).domains[0]).verified, 'sso: the TXT record verifies the domain', ok.body);
  const test = await b.call('POST', `${base}/test`, { token: w.ownerToken });
  await fakeNext({ email: 'owner@acme.io' });
  const r = await throughProvider(String(test.body.url));
  const done = await b.call('POST', '/api/auth/sso/callback', { token: w.ownerToken, body: r });
  check(done.status === 200 && done.body.test === true, 'sso: the owner\'s test sign-in works', done.body);
  const on = await b.call('POST', `${base}/enabled`, { token: w.ownerToken, body: { on: true } });
  check(on.status === 200 && (on.body.sso as { connection: { enabled: boolean } }).connection.enabled, 'sso: turned on', on.body);
}

async function signInFlow(w: World): Promise<void> {
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { SsoIdentity } = await import('../../../models/Sso');
  const b = new Browser();
  const r = await ssoSignIn(b, 'newbie@acme.io', { name: 'New Bie' });
  check(r.status === 200 && Boolean(tokenOf(r)) && b.jar.has('refreshToken'), 'sign-in: a new person signs in through SSO', r.body);
  const u = await User.findOne({ email: 'newbie@acme.io' }).lean<{ _id: Id; emailVerified: boolean; currentWorkspaceId?: Id }>();
  const ws = await Workspace.findById(w.ws).lean<{ members: Array<{ userId: Id; role: string }> }>();
  check(Boolean(u?.emailVerified) && ws?.members.some((m) => String(m.userId) === String(u?._id) && m.role === 'editor') === true, 'sign-in: just-in-time member with the default role (editor)');
  check(String(u?.currentWorkspaceId) === String(w.ws), 'sign-in: lands in the workspace');
  check(Boolean(await SsoIdentity.exists({ userId: u?._id })), 'sign-in: identity linked');
  const again = await ssoSignIn(new Browser(), 'newbie@acme.io', { name: 'New Bie' });
  check(again.status === 200 && (await User.countDocuments({ email: 'newbie@acme.io' })) === 1, 'sign-in: a second sign-in uses the same account');
  for (const tamper of ['wrong-nonce', 'wrong-aud', 'wrong-iss', 'expired', 'bad-signature', 'alg-none']) {
    const t = await ssoSignIn(new Browser(), 'newbie@acme.io', { tamper });
    check(t.status === 401 && t.body.code === 'token', `sign-in: ${tamper} token refused`, t.body);
  }
  const c = new Browser();
  const start = await c.call('POST', '/api/auth/sso/start', { body: { email: 'newbie@acme.io' } });
  await fakeNext({ email: 'newbie@acme.io' });
  const got = await throughProvider(String(start.body.url));
  check((await new Browser().call('POST', '/api/auth/sso/callback', { body: got })).status === 400, 'sign-in: another browser (no cookie) refused');
  check((await c.call('POST', '/api/auth/sso/callback', { body: got })).status === 200, 'sign-in: the starting browser finishes');
  check((await c.call('POST', '/api/auth/sso/callback', { body: got })).status === 400, 'sign-in: a replayed state refused');
  check((await new Browser().call('POST', '/api/auth/sso/start', { body: { email: 'x@nosso.io' } })).body.code === 'no-sso', 'sign-in: no SSO for other domains');
}

async function takeover(w: World): Promise<void> {
  const User = (await import('../../../models/User')).default;
  await User.create({ email: 'victim@elsewhere.io', name: 'Victim', password: PASSWORD, provider: 'local', emailVerified: true });
  // The workspace's provider asserts an address on a domain this workspace never verified.
  const r = await ssoSignIn(new Browser(), 'newbie@acme.io', { email: 'victim@elsewhere.io', sub: 'attacker-1' });
  check(r.status === 403 && r.body.code === 'account' && !tokenOf(r), 'takeover: an unverified domain is never linked', r.body);
  check((await User.countDocuments({ email: 'victim@elsewhere.io' })) === 1, 'takeover: nothing made either');
  await User.create({ email: 'early@acme.io', name: 'Early', password: PASSWORD, provider: 'local', emailVerified: false });
  const l = await ssoSignIn(new Browser(), 'early@acme.io');
  const after = await User.findOne({ email: 'early@acme.io' }).select('+password').lean<{ password?: string; emailVerified: boolean }>();
  check(l.status === 200 && !after?.password && after?.emailVerified === true, 'takeover: an unverified matching account is linked and loses its password', l.body);
  void w;
}

async function mfa(w: World): Promise<void> {
  const { TwoFactor } = await import('../../../models/TwoFactor');
  const User = (await import('../../../models/User')).default;
  const u = await User.findOne({ email: 'newbie@acme.io' }).lean<{ _id: Id }>();
  await TwoFactor.create({ userId: u?._id, secret: 'sealed-not-used', enabledAt: new Date(), recovery: [] });
  const ask = await ssoSignIn(new Browser(), 'newbie@acme.io', { mfa: true });
  check(ask.status === 200 && ask.body.twoStep === true && !tokenOf(ask), 'mfa: policy "ask" asks for the Cue code after SSO', ask.body);
  const { SsoConnection } = await import('../../../models/Sso');
  await SsoConnection.updateOne({ workspaceId: w.ws }, { $set: { mfaPolicy: 'trust-idp' } });
  const trusted = await ssoSignIn(new Browser(), 'newbie@acme.io', { mfa: true });
  check(trusted.status === 200 && Boolean(tokenOf(trusted)), 'mfa: trusting the provider skips the code when it did MFA', trusted.body);
  const noMfa = await ssoSignIn(new Browser(), 'newbie@acme.io', { mfa: false });
  check(noMfa.body.twoStep === true, 'mfa: still asked when the provider did not do MFA', noMfa.body);
  await TwoFactor.deleteMany({ userId: u?._id });
}

/** Domain changes need a fresh password (security review 2026-12-11): a stale sign-in is asked to confirm. */
async function domainSudo(w: World): Promise<void> {
  const User = (await import('../../../models/User')).default;
  const { generateAccessToken } = await import('../../../utils/jwt');
  const owner = await User.findById(w.owner);
  if (!owner) { check(false, 'sudo: owner missing'); return; }
  const stale = generateAccessToken(owner, new Date(Date.now() - 60 * 60_000));
  const base = `/api/workspaces/${w.ws}/sso/domains`;
  const b = new Browser();
  const add = await b.call('POST', base, { token: stale, body: { domain: 'acme2.io' } });
  check(add.status === 403 && add.body.code === 'reauth', 'sudo: adding a domain asks to confirm it is you', add.body);
  const ok = await b.call('POST', base, { token: stale, body: { domain: 'acme2.io', password: PASSWORD } });
  const dom = ((ok.body.sso as { domains?: Array<{ id: string; domain: string }> } | undefined)?.domains ?? []).find((d) => d.domain === 'acme2.io');
  check(ok.status === 200 && Boolean(dom), 'sudo: with the password it is added', ok.body);
  const ver = await new Browser().call('POST', `${base}/${dom?.id}/verify`, { token: stale });
  check(ver.status === 403 && ver.body.code === 'reauth', 'sudo: verifying a domain asks to confirm', ver.body);
  const del = await new Browser().call('DELETE', `${base}/${dom?.id}`, { token: stale });
  check(del.status === 403 && del.body.code === 'reauth', 'sudo: removing a domain asks to confirm', del.body);
  const gone = await new Browser().call('DELETE', `${base}/${dom?.id}`, { token: stale, body: { password: PASSWORD } });
  check(gone.status === 200, 'sudo: with the password it is removed', gone.body);
}

/** A two-step user on the domain: sets two-step up through the routes and returns the secret. */
async function twoStepUser(): Promise<string> {
  const User = (await import('../../../models/User')).default;
  await User.create({ email: 'pend@acme.io', name: 'Pen Ding', password: PASSWORD, provider: 'local', emailVerified: true });
  const b = new Browser();
  const t = tokenOf(await signIn(b, 'pend@acme.io'));
  const setup = await b.call('POST', '/api/auth/two-step/setup', { token: t, body: {} });
  const secret = String(setup.body.secret ?? '');
  const on = await b.call('POST', '/api/auth/two-step/enable', { token: t, body: { code: totpAt(base32Decode(secret) as Buffer, Date.now()) } });
  check(on.status === 200, 'pending: two-step on for a domain member', on.body);
  return secret;
}

const stepCode = (secret: string, steps: number): string => totpAt(base32Decode(secret) as Buffer, Date.now() + steps * 30_000);

/** A sign-in waiting for its code when Require SSO starts cannot finish (security review 2026-12-11). */
async function pendingChallenges(w: World, secret: string, domainId: string): Promise<Browser> {
  const { SsoDomain } = await import('../../../models/Sso');
  const waiting = new Browser();
  const first = await signIn(waiting, 'pend@acme.io');
  check(first.body.twoStep === true, 'pending: password sign-in waits for the code', first.body);
  await SsoDomain.updateOne({ _id: domainId }, { $set: { requireSso: true } });
  const late = await waiting.call('POST', '/api/auth/two-step/verify', { body: { code: stepCode(secret, 1) } });
  check(late.status === 403 && late.body.code === 'sso-required' && !tokenOf(late), 'pending: the code is refused once SSO is required', late.body);
  await SsoDomain.updateOne({ _id: domainId }, { $set: { requireSso: false } });
  const next = new Browser();
  check((await signIn(next, 'pend@acme.io')).body.twoStep === true, 'pending: another waiting sign-in');
  void w;
  return next;
}

/** Accounts on the domain past one sweep batch (lowered to 3), each with a password sign-in. */
async function seedPastOneBatch(): Promise<Id[]> {
  const User = (await import('../../../models/User')).default;
  const RefreshToken = (await import('../../../models/RefreshToken')).default;
  const { SignInEvent } = await import('../../../models/TwoFactor');
  (await import('../policy')).setSweepBatchForChecks(3);
  const ids: Id[] = [];
  const expiresAt = new Date(Date.now() + 86_400_000);
  for (let i = 0; i < 8; i++) {
    const u = await User.create({ email: `bulk${i}@acme.io`, name: `Bulk ${i}`, password: PASSWORD, provider: 'local', emailVerified: true });
    const family = crypto.randomUUID();
    await RefreshToken.create({ userId: u._id, family, hash: crypto.randomBytes(32).toString('hex'), expiresAt });
    if (i % 2) await SignInEvent.create({ userId: u._id, at: new Date(), method: 'password', family, expiresAt });
    ids.push(u._id as Id);
  }
  return ids;
}

/** Turning two-step on renews the sign-in; it must not take the SSO mark from another account's refresh cookie. */
async function noBorrowedMark(ssoBrowser: Browser): Promise<void> {
  const User = (await import('../../../models/User')).default;
  const RefreshToken = (await import('../../../models/RefreshToken')).default;
  const u = await User.create({ email: 'mark@elsewhere.io', name: 'Mark', password: PASSWORD, provider: 'local', emailVerified: true });
  const b = new Browser();
  const t = tokenOf(await signIn(b, 'mark@elsewhere.io'));
  const setup = await b.call('POST', '/api/auth/two-step/setup', { token: t, body: {} });
  b.jar.set('refreshToken', ssoBrowser.jar.get('refreshToken') ?? '');
  const on = await b.call('POST', '/api/auth/two-step/enable', { token: t, body: { code: totpAt(base32Decode(String(setup.body.secret ?? '')) as Buffer, Date.now()) } });
  check(on.status === 200, 'mark: two-step on with another account\'s SSO refresh cookie', on.body);
  check(!(await RefreshToken.exists({ userId: u._id, sso: true })), 'mark: the renewed sign-in does not take the other account\'s SSO mark');
}

/** After the sweep: every seeded family is gone; SSO sign-ins (marked, or older ones known by Recent sign-ins) and the owner's renew. */
async function afterSweep(bulk: Id[], ssoBrowser: Browser, ownerBrowser: Browser): Promise<void> {
  const RefreshToken = (await import('../../../models/RefreshToken')).default;
  const User = (await import('../../../models/User')).default;
  check((await RefreshToken.countDocuments({ userId: { $in: bulk } })) === 0, 'require: every non-SSO sign-in past one sweep batch is ended');
  check((await ssoBrowser.call('POST', '/api/auth/refresh')).status === 200, 'require: an SSO sign-in still renews');
  await noBorrowedMark(ssoBrowser);
  const newbie = await User.findOne({ email: 'newbie@acme.io' }).lean<{ _id: Id }>();
  await RefreshToken.updateMany({ userId: newbie?._id }, { $unset: { sso: 1 } });
  check((await ssoBrowser.call('POST', '/api/auth/refresh')).status === 200, 'require: an SSO sign-in from before the mark renews (Recent sign-ins)');
  check((await ownerBrowser.call('POST', '/api/auth/refresh')).status === 200, 'require: the owner\'s break-glass sign-in still renews');
}

/** Sign-ins the sweep never saw (Require SSO set straight in the database) are refused at refresh. */
async function sweepMissed(domainId: string): Promise<void> {
  const { SsoDomain } = await import('../../../models/Sso');
  const RefreshToken = (await import('../../../models/RefreshToken')).default;
  const User = (await import('../../../models/User')).default;
  const { forgetSsoRequirements } = await import('../policy');
  // Straight in the database: no sweep runs. Forget this process's cached "not required" as another process would after 30 s.
  const flip = async (on: boolean) => { await SsoDomain.updateOne({ _id: domainId }, { $set: { requireSso: on } }); forgetSsoRequirements(); };
  await flip(false);
  const late = new Browser();
  check(Boolean(tokenOf(await signIn(late, 'admin@acme.io'))), 'missed: a password sign-in the sweep never sees');
  const tabs = new Browser();
  check(Boolean(tokenOf(await signIn(tabs, 'bulk0@acme.io'))), 'missed: a second one');
  const oldJar = new Map(tabs.jar);
  check((await tabs.call('POST', '/api/auth/refresh')).status === 200, 'missed: it renews while SSO is not required');
  await flip(true);
  check((await late.call('POST', '/api/auth/refresh')).status === 401, 'missed: a non-SSO refresh is refused once SSO is required');
  tabs.jar = oldJar;
  check((await tabs.call('POST', '/api/auth/refresh')).status === 401, 'missed: the two-tab grace refresh is refused too');
  const ids = (await User.find({ email: { $in: ['admin@acme.io', 'bulk0@acme.io'] } }).select('_id').lean<Array<{ _id: Id }>>()).map((u) => u._id);
  check((await RefreshToken.countDocuments({ userId: { $in: ids } })) === 0, 'missed: the refused sign-ins are ended');
  await settle();
  const { Activity } = await import('../../../models/Activity');
  check(Boolean(await Activity.exists({ action: 'account.sign_in_refused', detail: /at refresh/ })), 'missed: the refused refresh is audited');
}

async function requireSso(w: World): Promise<void> {
  const b = new Browser();
  const secret = await twoStepUser();
  const before = new Browser();
  const edToken = tokenOf(await signIn(before, 'ed@acme.io'));
  check(Boolean(edToken), 'require: a password sign-in before the rule');
  const view = await b.call('GET', `/api/workspaces/${w.ws}/sso`, { token: w.ownerToken });
  const dom = ((view.body.sso as { domains: Array<{ id: string }> }).domains)[0];
  const waiting = await pendingChallenges(w, secret, dom.id);
  const bulk = await seedPastOneBatch();
  const ssoBrowser = new Browser();
  check((await ssoSignIn(ssoBrowser, 'newbie@acme.io')).status === 200, 'require: an SSO sign-in before the rule');
  const ownerBrowser = new Browser();
  check(Boolean(tokenOf(await signIn(ownerBrowser, 'owner@acme.io'))), 'require: the owner\'s password sign-in before the rule');
  const on = await b.call('PATCH', `/api/workspaces/${w.ws}/sso/domains/${dom.id}`, { token: w.ownerToken, body: { requireSso: true } });
  check(on.status === 200, 'require: turned on', on.body);
  const { TwoStepChallenge } = await import('../../../models/TwoFactor');
  check((await TwoStepChallenge.countDocuments({ method: { $ne: 'sso' } })) === 0, 'require: waiting two-step sign-ins are ended');
  await afterSweep(bulk, ssoBrowser, ownerBrowser);
  const after = await waiting.call('POST', '/api/auth/two-step/verify', { body: { code: stepCode(secret, 2) } });
  check(after.status === 401 && !tokenOf(after), 'require: the waiting sign-in cannot finish', after.body);
  check((await before.call('POST', '/api/auth/refresh')).status === 401, 'require: the domain\'s password sign-ins are ended');
  const refused = await signIn(new Browser(), 'ed@acme.io');
  check(refused.status === 403 && refused.body.code === 'sso-required', 'require: password sign-in refused for the domain', refused.body);
  const glass = await signIn(new Browser(), 'owner@acme.io');
  check(glass.status === 200 && Boolean(tokenOf(glass)), 'require: the owner keeps a break-glass password sign-in', glass.body);
  const sso = await ssoSignIn(new Browser(), 'ed@acme.io');
  check(sso.status === 200 && Boolean(tokenOf(sso)), 'require: SSO still signs the member in', sso.body);
  await settle();
  const { Activity } = await import('../../../models/Activity');
  check(Boolean(await Activity.exists({ workspaceId: w.ws, action: 'account.sign_in_refused' })), 'require: the refusal is audited');
  check(Boolean(await Activity.exists({ workspaceId: w.ws, action: 'account.signed_in', detail: /break-glass/ })), 'require: the break-glass sign-in is audited');
  check(Boolean(await Activity.exists({ workspaceId: w.ws, action: 'sso.required' })), 'require: turning it on is audited');
  await sweepMissed(dom.id);
  await managedAccount(tokenOf(sso), w.ownerToken);
}

/** A managed account cannot leave the rule by moving its address off the domain or adding a password; the owner can. */
async function managedAccount(edToken: string, ownerToken: string): Promise<void> {
  const User = (await import('../../../models/User')).default;
  const { hashOneTimeToken } = await import('../../../utils/oneTimeToken');
  const b = new Browser();
  const move = await b.call('POST', '/api/auth/email-change', { token: edToken, body: { email: 'ed@gmail.example', password: PASSWORD } });
  check(move.status === 409 && move.body.code === 'managed', 'managed: a member cannot move the address off the domain', move.body);
  const raw = 'link-asked-before-the-rule-0001';
  await User.updateOne({ email: 'ed@acme.io' }, { $set: { pendingEmail: 'ed@gmail.example', emailChangeToken: hashOneTimeToken(raw), emailChangeExpires: new Date(Date.now() + 600_000) } });
  const confirm = await b.call('POST', '/api/auth/email-change/confirm', { body: { token: raw } });
  check(confirm.status === 409 && Boolean(await User.exists({ email: 'ed@acme.io' })), 'managed: a link asked for before the rule does not move it either', confirm.body);
  const newbie = await ssoSignIn(new Browser(), 'newbie@acme.io');
  const pw = await b.call('POST', '/api/auth/password', { token: tokenOf(newbie), body: { password: 'Another-Pass123!' } });
  const row = await User.findOne({ email: 'newbie@acme.io' }).select('+password').lean<{ password?: string }>();
  check(pw.status === 409 && !row?.password, 'managed: an account made by SSO cannot add a password', pw.body);
  const own = await b.call('POST', '/api/auth/email-change', { token: ownerToken, body: { email: 'olive@elsewhere.example', password: PASSWORD } });
  check(own.status === 200, "managed: the owner's break-glass account can still change its address", own.body);
}

async function app(): Promise<Server> {
  const express = (await import('express')).default;
  const a = express();
  a.set('trust proxy', false);
  a.use(express.json());
  a.use((await import('cookie-parser')).default());
  a.use((await import('../../../middleware/requestOrigin')).requestOrigin);
  const fake = await import('../fake/fakeIdp');
  a.use('/api/dev/fake-oidc', fake.fakeOidcRouter() ?? express.Router());
  a.use('/api/dev/fake-dns', fake.fakeDnsRouter() ?? express.Router());
  a.use('/api/auth', (await import('../../../routes/authRoutes')).default);
  a.use('/api/workspaces', (await import('../../../routes/workspaceRoutes')).default);
  return new Promise((r) => { const s = a.listen(port, '127.0.0.1', () => r(s)); });
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  port = await freePort();
  process.env.PUBLIC_API_URL = `http://127.0.0.1:${port}`;
  process.env.MONGODB_URI = await openCheckDb('sso-audit');
  const server = await app();
  try {
    const w = await world();
    await audit(w);
    await settings(w);
    await signInFlow(w);
    await takeover(w);
    await mfa(w);
    await domainSudo(w);
    await requireSso(w);
  } catch (e) {
    check(false, 'crashed', (e as Error).stack);
  } finally {
    server.close();
    await closeCheckDb();
    redis.kill();
  }
  finish();
}

void main();
