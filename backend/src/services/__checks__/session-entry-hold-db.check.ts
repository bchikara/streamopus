/**
 * Entering a session by its link, and getting into its video room, while the
 * host is suspended (services/trust/holds.ts), against a real Mongo and a
 * throwaway Redis through the real routes:
 *   - POST /api/sessions/join/:token/enter answers 410 (code removed) and makes
 *     no guest account and no crew entry, signed out or signed in;
 *   - POST /api/livekit/token refuses crew already seated (410, code removed);
 *   - with the host not suspended (before, and after unsuspend) both work.
 *
 *   run:   npx tsx src/services/__checks__/session-entry-hold-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI's server, default localhost:27017; a
 *          database of its own, utils/__checks__/checkDb.ts) and redis-server
 *          (a throwaway one on a free port; never the shared Redis).
 */
import type { Server } from 'node:http';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { check, finish, freePort, request, throwawayRedis, type Answer } from '../publicApi/__checks__/harness';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';

type Id = mongoose.Types.ObjectId;
let port = 0;

const call = (method: string, p: string, opts: { token?: string; body?: unknown } = {}): Promise<Answer> =>
  request(port, method, p, { headers: { Connection: 'close', ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) }, body: opts.body });

async function makeUser(email: string): Promise<{ id: Id; token: string }> {
  const User = (await import('../../models/User')).default;
  const u = await User.create({ email, name: email.split('@')[0], password: 'CheckPass123!', provider: 'local', emailVerified: true });
  const token = jwt.sign({ userId: String(u._id), email: u.email, tv: u.tokenVersion ?? 0 }, process.env.JWT_SECRET as string, { expiresIn: '30m' });
  return { id: u._id as Id, token };
}

async function setSuspended(userId: Id, on: boolean): Promise<void> {
  const User = (await import('../../models/User')).default;
  const { forgetSuspension } = await import('../trust/holds');
  await User.updateOne({ _id: userId }, on ? { $set: { suspension: { at: new Date(), reason: 'other' } } } : { $unset: { suspension: 1 } });
  forgetSuspension(String(userId));
}

const guestCount = async (): Promise<number> => (await import('../../models/User')).default.countDocuments({ provider: 'guest' });
const crewOf = async (id: Id): Promise<number> => ((await (await import('../../models/Session')).default.findById(id).lean<{ crew?: unknown[] }>())?.crew ?? []).length;

async function holds(): Promise<void> {
  const owner = await makeUser('entry-hold-owner@example.test');
  const member = await makeUser('entry-hold-member@example.test');
  const visitor = await makeUser('entry-hold-visitor@example.test');
  const Session = (await import('../../models/Session')).default;
  const shareToken = `share-${String(new mongoose.Types.ObjectId())}`;
  const s = await Session.create({ userId: owner.id, name: 'Held show', date: new Date(), startTime: '10:00', endTime: '11:00', timezone: 'UTC', shareToken });
  const room = String(s._id);

  const first = await call('POST', `/api/sessions/join/${shareToken}/enter`, { token: member.token });
  check(first.status === 200 && first.body.role === 'guest', 'normal host: a signed-in visitor enters as guest', first);
  check((await call('POST', '/api/livekit/token', { token: member.token, body: { roomName: room } })).status === 200, 'normal host: crew gets a LiveKit token');

  await setSuspended(owner.id, true);
  const guestsBefore = await guestCount();
  const crewBefore = await crewOf(s._id as Id);
  const anon = await call('POST', `/api/sessions/join/${shareToken}/enter`, { body: { name: 'Sneaky' } });
  check(anon.status === 410 && anon.body.code === 'removed' && anon.body.sessionId === undefined, 'suspended host: signed-out enter is 410 removed', anon);
  check(anon.headers['set-cookie'] === undefined && anon.body.accessToken === undefined, 'suspended host: no sign-in handed out', anon.headers['set-cookie']);
  const signed = await call('POST', `/api/sessions/join/${shareToken}/enter`, { token: visitor.token });
  check(signed.status === 410 && signed.body.code === 'removed', 'suspended host: signed-in enter is 410 removed', signed);
  check((await guestCount()) === guestsBefore, 'suspended host: no guest account made');
  check((await crewOf(s._id as Id)) === crewBefore, 'suspended host: crew untouched');
  const lk = await call('POST', '/api/livekit/token', { token: member.token, body: { roomName: room } });
  check(lk.status === 410 && lk.body.code === 'removed' && lk.body.token === undefined, 'suspended host: crew gets no LiveKit token', lk);

  await setSuspended(owner.id, false);
  const after = await call('POST', `/api/sessions/join/${shareToken}/enter`, { body: { name: 'Welcome' } });
  check(after.status === 200 && after.body.role === 'guest' && (await guestCount()) === guestsBefore + 1, 'after unsuspend: a new guest enters', after);
  check((await crewOf(s._id as Id)) === crewBefore + 1, 'after unsuspend: the guest is on the crew');
  check((await call('POST', '/api/livekit/token', { token: member.token, body: { roomName: room } })).status === 200, 'after unsuspend: crew gets a LiveKit token again');
}

async function app(): Promise<Server> {
  const express = (await import('express')).default;
  const a = express();
  a.set('trust proxy', false);
  a.use(express.json());
  a.use((await import('cookie-parser')).default());
  a.use('/api/sessions', (await import('../../routes/sessionRoutes')).default);
  a.use('/api/livekit', (await import('../../routes/livekitRoutes')).default);
  port = await freePort();
  return new Promise((r) => { const srv = a.listen(port, '127.0.0.1', () => r(srv)); });
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  process.env.MONGODB_URI = await openCheckDb('session-entry-hold');
  const server = await app();
  try {
    await holds();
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
