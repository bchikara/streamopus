/**
 * Follow-ups of the security sweep of 2026-12-17 against a real Mongo and a
 * throwaway Redis, through the real routes where there is one:
 *   - suspension holds: the overlay read and the join-by-link page answer 410
 *     while the owner is suspended, and work again after;
 *   - API keys under "Require SSO": an unmarked key of a managed member is
 *     refused (403 sso_required), new keys only from an SSO sign-in, the
 *     owner exempt, and turning the rule off restores the old key;
 *   - verified custom and SSO domains are read again: still proved = kept;
 *     resolver failures never count and still record the attempt; misses
 *     unverify only once they span 72 hours (SSO no longer required, links
 *     stop using the host, audit lines), with notices to owners and admins
 *     when misses start and at unverify; a proof resets the run;
 *   - the join-by-link read is rate limited (429 past 300 per 15 minutes);
 *
 *   run:   npx tsx src/services/__checks__/sweep-followups-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI's server, default localhost:27017; a
 *          database of its own, utils/__checks__/checkDb.ts) and redis-server
 *          (a throwaway one on a free port; never the shared Redis).
 */
import type { Server } from 'node:http';
import mongoose from 'mongoose';
import { check, finish, freePort, request, throwawayRedis, type Answer } from '../publicApi/__checks__/harness';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';
process.env.SSO_FAKE_DNS = '1';
process.env.CUSTOM_DOMAIN_TARGET = 'domains.cue.test';

type Id = mongoose.Types.ObjectId;
let port = 0;

const call = (method: string, p: string, opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<Answer> =>
  request(port, method, p, { headers: { Connection: 'close', ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}), ...opts.headers }, body: opts.body });

async function makeUser(email: string): Promise<Id> {
  const User = (await import('../../models/User')).default;
  const u = await User.create({ email, name: email.split('@')[0], password: 'CheckPass123!', provider: 'local', emailVerified: true });
  return u._id as Id;
}

async function setSuspended(userId: Id, on: boolean): Promise<void> {
  const User = (await import('../../models/User')).default;
  const { forgetSuspension } = await import('../trust/holds');
  await User.updateOne({ _id: userId }, on ? { $set: { suspension: { at: new Date(), reason: 'other' } } } : { $unset: { suspension: 1 } });
  forgetSuspension(String(userId));
}

async function holds(): Promise<void> {
  const owner = await makeUser('hold-owner@example.test');
  const Session = (await import('../../models/Session')).default;
  const Setup = (await import('../../models/Setup')).default;
  const { createOverlayLink } = await import('../overlayLink');
  const shareToken = `share-${String(new mongoose.Types.ObjectId())}`;
  await Session.create({ userId: owner, name: 'Held show', date: new Date(), startTime: '10:00', endTime: '11:00', timezone: 'UTC', shareToken });
  const setup = await Setup.create({ userId: owner, name: 'Kit' });
  const overlay = await createOverlayLink(setup);

  check((await call('GET', `/api/sessions/join/${shareToken}`)).status === 200, 'join: the link works before');
  check((await call('GET', `/api/overlay/${overlay}`)).status === 200, 'overlay: the link works before');
  await setSuspended(owner, true);
  const join = await call('GET', `/api/sessions/join/${shareToken}`);
  check(join.status === 410 && join.body.session === undefined, 'join: 410 with nothing of the session while the host is suspended', join);
  const ov = await call('GET', `/api/overlay/${overlay}`);
  check(ov.status === 410 && ov.body.overlay === undefined, 'overlay: 410 while the owner is suspended', ov);
  const { authOverlaySocket } = await import('../../socket/overlaySocket');
  const fakeSocket = { handshake: { address: '127.0.0.1', headers: {} }, data: {} } as unknown as Parameters<typeof authOverlaySocket>[0];
  check((await authOverlaySocket(fakeSocket, overlay)) instanceof Error, 'overlay: the live socket is refused too');
  await setSuspended(owner, false);
  check((await call('GET', `/api/sessions/join/${shareToken}`)).status === 200, 'join: works again after unsuspend');
  check((await call('GET', `/api/overlay/${overlay}`)).status === 200, 'overlay: works again after unsuspend');
}

/** API keys under "Require SSO" (services/sso/apiKeyPolicy.ts): use path and create path. */
async function ssoKeys(): Promise<void> {
  const owner = await makeUser('boss@sso-keys.test');
  const member = await makeUser('dev@sso-keys.test');
  const Workspace = (await import('../../models/Workspace')).default;
  const User = (await import('../../models/User')).default;
  const { SsoConnection, SsoDomain } = await import('../../models/Sso');
  const RefreshToken = (await import('../../models/RefreshToken')).default;
  const { createKey, rollKey, DeveloperError } = await import('../developer/apiKeys');
  const { forgetSsoRequirements } = await import('../sso/policy');
  const ws = await Workspace.create({ name: 'SSO team', ownerId: owner, members: [{ userId: owner, role: 'owner', joinedAt: new Date() }, { userId: member, role: 'editor', joinedAt: new Date() }] });
  await User.updateMany({ _id: { $in: [owner, member] } }, { $set: { currentWorkspaceId: ws._id } });
  await SsoConnection.collection.insertOne({ workspaceId: ws._id, protocol: 'oidc', provider: 'okta', issuer: 'https://idp.example.test', enabled: true, createdBy: owner, updatedBy: owner });
  await SsoDomain.create({ workspaceId: ws._id, domain: 'sso-keys.test', token: 'tok', verifiedAt: new Date(), requireSso: false, addedBy: owner });
  const setRequired = async (on: boolean) => { await SsoDomain.updateOne({ domain: 'sso-keys.test' }, { $set: { requireSso: on } }); forgetSsoRequirements(); };
  const me = (key: string) => call('GET', '/api/v1/me', { token: key });
  const refused = async (fn: () => Promise<unknown>): Promise<string | null> => {
    try { await fn(); return null; } catch (e) { return e instanceof DeveloperError ? `${e.status}:${e.code ?? ''}` : String(e); }
  };

  const before = await createKey(String(member), { name: 'old', scopes: ['shows:read'] });
  const ownerKey = await createKey(String(owner), { name: 'owner', scopes: ['shows:read'] });
  check((await me(before.secret)).status === 200, 'sso keys: a member key works while SSO is not required');
  await setRequired(true);
  const r = await me(before.secret);
  check(r.status === 403 && r.body.error?.code === 'sso_required', 'sso keys: turning Require SSO on stops the member key made without SSO', r.body);
  check((await me(ownerKey.secret)).status === 200, 'sso keys: the owner\'s key keeps working (break-glass)');
  const hour = new Date(Date.now() + 3_600_000);
  // The member holds a password sign-in AND a live SSO sign-in elsewhere: only the request's own sign-in counts.
  await RefreshToken.create({ userId: member, family: 'fam-pw', hash: `pw-${String(member)}`, tv: 0, authAt: new Date(), persist: false, expiresAt: hour });
  await RefreshToken.create({ userId: member, family: 'fam-sso', hash: `h-${String(member)}`, tv: 0, authAt: new Date(), persist: false, expiresAt: hour, sso: true });
  const pw = { family: 'fam-pw' };
  check((await refused(() => createKey(String(member), { name: 'pw', scopes: ['shows:read'] }, Date.now(), pw))) === '403:sso-required', 'sso keys: a password session gets no key, even with an SSO session open elsewhere');
  check((await refused(() => createKey(String(member), { name: 'none', scopes: ['shows:read'] }))) === '403:sso-required', 'sso keys: a session naming no sign-in gets no key');
  check((await refused(() => rollKey(String(member), before.key.id, Date.now(), pw))) === '403:sso-required', 'sso keys: no roll from a password session');
  check((await refused(() => createKey(String(member), { name: 'x', scopes: ['shows:read'] }, Date.now(), { family: 'fam-of-someone-else' }))) === '403:sso-required', 'sso keys: an unknown family lends nothing');
  const viaSso = await createKey(String(member), { name: 'sso', scopes: ['shows:read'] }, Date.now(), { family: 'fam-sso' });
  check((await me(viaSso.secret)).status === 200, 'sso keys: a key made from an SSO sign-in works under the rule');
  check((await me(before.secret)).status === 403, 'sso keys: the old key stays refused even with an SSO sign-in now');
  await setRequired(false);
  check((await me(before.secret)).status === 200, 'sso keys: turning the rule off lets the old key work again');
  // With no rule in force, a password session's key carries no SSO mark, so it stops when the rule comes back.
  const pwKey = await createKey(String(member), { name: 'pw-free', scopes: ['shows:read'] }, Date.now(), pw);
  const { ApiKey } = await import('../../models/ApiKey');
  check((await ApiKey.findById(pwKey.key.id).lean())?.sso !== true, 'sso keys: no mark on a key from a password session while no rule is in force');
  await setRequired(true);
  check((await me(pwKey.secret)).status === 403, 'sso keys: that key is refused once the rule is on');
  await setRequired(false);
  // The access token names its sign-in: the family travels from sign-in to req.user (utils/jwt.ts fam).
  const { generateAccessToken, verifyAccessToken } = await import('../../utils/jwt');
  const u = await User.findById(member);
  check(Boolean(u) && verifyAccessToken(generateAccessToken(u as NonNullable<typeof u>, new Date(), 'fam-sso')).fam === 'fam-sso', 'sso keys: the access token carries its refresh family');
}

/** Verified domains read again (services/domainRecheck.ts), against the fake DNS tables. */
async function domainRecheck(): Promise<void> {
  const owner = await makeUser('owner@recheck.test');
  const admin = await makeUser('admin@elsewhere-recheck.test');
  const ws = await (await import('../../models/Workspace')).default.create({ name: 'Recheck team', ownerId: owner, members: [{ userId: owner, role: 'owner', joinedAt: new Date() }, { userId: admin, role: 'admin', joinedAt: new Date() }] });
  const { CustomDomain } = await import('../../models/CustomDomain');
  const { SsoConnection, SsoDomain } = await import('../../models/Sso');
  const { setFakeCname, setFakeTxt, setFakeDnsFailure } = await import('../sso/dns');
  const { recheckDomains } = await import('../domainRecheck');
  const { ssoRequirementFor, forgetSsoRequirements } = await import('../sso/policy');
  const { TXT_NAME, txtValue } = await import('../../utils/ssoRules');
  const { RECHECK_EVERY_MS, MIN_FAILING_MS, MAX_UNPROVED_MS } = await import('../../utils/domainRecheckRules');
  const { Notification } = await import('../../models/Notification');
  const { Activity } = await import('../../models/Activity');
  const t0 = Date.now();
  const long = new Date(t0 - RECHECK_EVERY_MS - 60_000);
  const host = 'live.recheck.test';
  const cd = await CustomDomain.create({ workspaceId: ws._id, host, token: 'ctok', verifiedAt: long, checkedAt: long, addedBy: owner });
  await SsoConnection.collection.insertOne({ workspaceId: ws._id, protocol: 'oidc', provider: 'okta', issuer: 'https://idp.recheck.test', enabled: true, createdBy: owner, updatedBy: owner });
  const sd = await SsoDomain.create({ workspaceId: ws._id, domain: 'recheck.test', token: 'stok', verifiedAt: long, checkedAt: long, requireSso: true, addedBy: owner });
  // The SSO-keys domain above has no TXT record; take it out of this run's picture.
  await SsoDomain.updateMany({ _id: { $ne: sd._id } }, { $set: { verifiedAt: null } });
  setFakeTxt(TXT_NAME(host), txtValue('ctok'));
  setFakeCname(host, process.env.CUSTOM_DOMAIN_TARGET ?? '');
  setFakeTxt(TXT_NAME('recheck.test'), txtValue('stok'));
  const step = RECHECK_EVERY_MS + 60_000;
  const at = (i: number) => new Date(t0 + i * step);
  const pass = async (i: number) => recheckDomains(at(i));
  const mine = { kind: 'domain_check', userId: { $in: [owner, admin] } };

  await pass(0);
  let c = await CustomDomain.findById(cd._id).lean();
  check(Boolean(c?.verifiedAt) && c?.failedChecks === 0 && c?.lastAttemptAt?.getTime() === at(0).getTime(), 'recheck: records still there: stays verified, attempt recorded', c);
  check(Boolean(await ssoRequirementFor('a@recheck.test')), 'recheck: SSO still required while the TXT proves the domain');

  // Resolver failures (SERVFAIL) are not misses, and the attempt is still recorded so the row moves to the back.
  // Last proof: at(0). Under 7 days of failures the domain keeps its status; at 4 days owners and admins are warned.
  setFakeDnsFailure(TXT_NAME('recheck.test'), true);
  for (let i = 1; i <= 15; i++) await pass(i);
  let s = await SsoDomain.findById(sd._id).lean();
  check(Boolean(s?.verifiedAt) && s?.failedChecks === 0 && !s?.firstFailedAt, 'recheck: resolver failures over ~3.8 days neither unverify nor count', s);
  check(s?.lastAttemptAt?.getTime() === at(15).getTime() && s?.lastProvedAt?.getTime() === at(0).getTime(), 'recheck: an erroring row records its attempt (no starvation), the last proof stays put', s);
  check((await Notification.countDocuments(mine)) === 0, 'recheck: resolver failures under 4 days alert nobody');
  let i = 16;
  while (at(i).getTime() - at(0).getTime() < MAX_UNPROVED_MS) { await pass(i); i++; }
  s = await SsoDomain.findById(sd._id).lean();
  check(Boolean(s?.verifiedAt) && Boolean(await ssoRequirementFor('a@recheck.test')), 'recheck: SERVFAIL just under 7 days keeps the domain verified and enforced', s);
  const unproved = await Notification.find({ ...mine, title: /has not been able to check/ }).lean();
  check(unproved.length === 2, 'recheck: owner and admin warned once at 4 days without a proof', unproved.map((n) => n.title));
  await pass(i);
  s = await SsoDomain.findById(sd._id).lean();
  forgetSsoRequirements();
  check(!s?.verifiedAt && !(await ssoRequirementFor('a@recheck.test')), 'recheck: SERVFAIL for 7 days unverifies: no proof for 7 days, whatever the answers', s);
  c = await CustomDomain.findById(cd._id).lean();
  check(Boolean(c?.verifiedAt), 'recheck: the custom domain kept proving itself and stays verified', c);
  setFakeDnsFailure(TXT_NAME('recheck.test'), false);
  // The owner verifies it again; the miss rules below start from there.
  i++;
  await SsoDomain.updateOne({ _id: sd._id }, { $set: { verifiedAt: at(i), lastProvedAt: at(i), lastAttemptAt: null, failedChecks: 0, firstFailedAt: null } });
  await Notification.deleteMany(mine);
  await Activity.deleteMany({ workspaceId: ws._id });

  // Authoritative misses: unverified only once they span MIN_FAILING_MS (72 h), with notices.
  setFakeTxt(TXT_NAME(host), null);
  setFakeTxt(TXT_NAME('recheck.test'), null);
  const first = i + 1;
  for (let i = first; i < first + 4; i++) await pass(i);
  s = await SsoDomain.findById(sd._id).lean();
  c = await CustomDomain.findById(cd._id).lean();
  check(Boolean(s?.verifiedAt) && s?.failedChecks === 4 && Boolean(c?.verifiedAt), 'recheck: 4 misses within a day do not unverify yet', s);
  const warned = await Notification.find(mine).lean();
  check(warned.length === 4 && new Set(warned.map((n) => String(n.userId))).size === 2, 'recheck: owner and admin told once per domain when misses start', warned.map((n) => n.title));
  i = first + 4;
  while (at(i).getTime() - at(first).getTime() < MIN_FAILING_MS) { await pass(i); i++; }
  s = await SsoDomain.findById(sd._id).lean();
  check(Boolean(s?.verifiedAt) && Boolean(await ssoRequirementFor('a@recheck.test')), 'recheck: still verified and enforced just short of 72 hours of misses', s);
  const r = await pass(i);
  c = await CustomDomain.findById(cd._id).lean();
  s = await SsoDomain.findById(sd._id).lean();
  check(r.custom === 1 && r.sso === 1, 'recheck: the pass at 72 hours reports both unverified', r);
  check(!c?.verifiedAt && c?.lastCheck?.txt === false, 'recheck: the custom domain is unverified', c);
  check(!s?.verifiedAt, 'recheck: the SSO domain is unverified', s);
  forgetSsoRequirements();
  check(!(await ssoRequirementFor('a@recheck.test')), 'recheck: an unverified SSO domain requires nothing');
  const { activeHostOf } = await import('../customDomains/resolve');
  check((await activeHostOf(ws._id)) === null, 'recheck: links no longer use the unverified host');
  const lines = await Activity.find({ workspaceId: ws._id, action: { $in: ['domain.unverified', 'sso.domain_unverified'] } }).lean();
  check(lines.length === 2, 'recheck: one audit line each', lines.map((l) => l.action));
  check((await Notification.countDocuments({ ...mine, title: /no longer verified/ })) === 4, 'recheck: owner and admin told when each is unverified');

  // A miss then a proof resets the run.
  await CustomDomain.updateOne({ _id: cd._id }, { $set: { verifiedAt: long, lastAttemptAt: null, failedChecks: 2, firstFailedAt: long } });
  setFakeTxt(TXT_NAME(host), txtValue('ctok'));
  await pass(i + 1);
  c = await CustomDomain.findById(cd._id).lean();
  check(Boolean(c?.verifiedAt) && c?.failedChecks === 0 && !c?.firstFailedAt, 'recheck: a proof resets the run', c);
}

/** The join-by-link read: 300 in 15 minutes per address, then 429 (Redis-backed, so it holds across servers). Runs last: it spends this address's budget. */
async function joinLimit(): Promise<void> {
  let first429 = 0;
  for (let i = 1; i <= 302 && !first429; i++) {
    const r = await call('GET', `/api/sessions/join/nope-${i}`);
    if (r.status === 429) first429 = i;
  }
  check(first429 > 290 && first429 <= 302, 'limits: the join read answers 429 just past its limit', first429);
}

async function app(): Promise<Server> {
  const express = (await import('express')).default;
  const a = express();
  a.set('trust proxy', false);
  a.use(express.json());
  a.use((await import('cookie-parser')).default());
  a.use('/api/sessions', (await import('../../routes/sessionRoutes')).default);
  a.use('/api/overlay', (await import('../../routes/overlayRoutes')).default);
  a.use('/api/v1', (await import('../../routes/v1Routes')).default);
  port = await freePort();
  return new Promise((r) => { const s = a.listen(port, '127.0.0.1', () => r(s)); });
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  process.env.MONGODB_URI = await openCheckDb('sweep-followups');
  const server = await app();
  try {
    await holds();
    await ssoKeys();
    await domainRecheck();
    await joinLimit();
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
