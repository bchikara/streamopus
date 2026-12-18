/**
 * Follow-ups of the security sweep of 2026-12-17 against a real Mongo and a
 * throwaway Redis, through the real routes where there is one:
 *   - suspension holds: the overlay read and the join-by-link page answer 410
 *     while the owner is suspended, and work again after;
 *   - API keys under "Require SSO": an unmarked key of a managed member is
 *     refused (403 sso_required), new keys only from an SSO sign-in, the
 *     owner exempt, and turning the rule off restores the old key;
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
  check((await refused(() => createKey(String(member), { name: 'pw', scopes: ['shows:read'] }))) === '403:sso-required', 'sso keys: no new key without an SSO sign-in');
  check((await refused(() => rollKey(String(member), before.key.id))) === '403:sso-required', 'sso keys: no roll without an SSO sign-in');
  await RefreshToken.create({ userId: member, family: 'fam-sso', hash: `h-${String(member)}`, tv: 0, authAt: new Date(), persist: false, expiresAt: new Date(Date.now() + 3_600_000), sso: true });
  const viaSso = await createKey(String(member), { name: 'sso', scopes: ['shows:read'] });
  check((await me(viaSso.secret)).status === 200, 'sso keys: a key made from an SSO sign-in works under the rule');
  check((await me(before.secret)).status === 403, 'sso keys: the old key stays refused even with an SSO sign-in now');
  await setRequired(false);
  check((await me(before.secret)).status === 200, 'sso keys: turning the rule off lets the old key work again');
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
