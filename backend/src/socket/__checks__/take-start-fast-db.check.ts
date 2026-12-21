/**
 * Record starts in about a second, not 10-22 s (rec-start-fast, 2026-12-20), against a real Mongo, Redis and the
 * real start-recording handler.
 *
 *   run:   CHECK_MONGO_URI=mongodb://127.0.0.1:<port> REDIS_HOST=127.0.0.1 REDIS_PORT=<own redis-server> \
 *          npx tsx src/socket/__checks__/take-start-fast-db.check.ts
 *   needs: CHECK_MONGO_URI (its own database, dropped at the end) and its own redis-server (never 6379).
 *
 * The bug: the start awaited, one after another, the role, the session, the plan, the whole stage state (setup,
 * scenes, chat, polls) for the consent gate, the host's Consent upsert (a full collection scan: the only
 * { sessionId, userId } index is partial and the planner never picked it), a full session save, the take's stamp,
 * its Recording, the consent log, private talks and a stage broadcast, and only then answered.
 *
 * Asserts, with every database round trip slowed by SLOW_MS: the host's start answers within BUDGET round trips;
 * the bookkeeping still lands after the answer (host consent row, take on the consent log, Recording bound);
 * a double click makes one take and both presses get its id; a guest pressing Record gets no take; a guest on
 * stage who has not agreed blocks the take (no Recording, session not recording); a read-only payer (trial ended,
 * USAGE_ENFORCE) is refused; and Consent lookups by session use an index.
 */
import type { Types } from 'mongoose';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

process.env.MONGODB_URI = checkDbUri('take-start-fast');
process.env.USAGE_ENFORCE = 'true';
if (!process.env.REDIS_PORT || process.env.REDIS_PORT === '6379') {
  process.stdout.write('FAIL set REDIS_HOST/REDIS_PORT to a throwaway redis-server (never 6379, the dev one)\n');
  process.exit(1);
}

let failed = 0;
const t = (name: string, ok: boolean, extra: unknown = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra !== '' ? `  ${JSON.stringify(extra)}` : ''}\n`);
};

/** One Mongo round trip under load. */
const SLOW_MS = 300;
/** Round trips the answer may wait for: the plan's chain (session, show, workspace, payer) and claim, bind, date. */
const BUDGET = 9;

type Ack = { ok: boolean; recordingId?: string; message?: string; recordingStartTime?: number };
type Handler = (data: unknown, ack?: (r: unknown) => void) => Promise<void>;

function fakeSocket(userId: string) {
  const handlers = new Map<string, Handler>();
  const emitted: Array<{ event: string; data: unknown }> = [];
  const socket = {
    id: `check-${userId}`,
    // No cached role: the role is read from the database like a first press.
    data: { userId },
    on: (event: string, fn: Handler) => { handlers.set(event, fn); },
    emit: (event: string, data: unknown) => { emitted.push({ event, data }); },
  };
  return { socket, handlers, emitted };
}

/** Every query and save waits SLOW_MS first, as on a loaded server. Returns the undo. */
async function slowDatabase(): Promise<() => void> {
  const mongoose = (await import('mongoose')).default;
  const exec = mongoose.Query.prototype.exec;
  const save = mongoose.Model.prototype.save;
  const wait = () => new Promise((r) => setTimeout(r, SLOW_MS));
  mongoose.Query.prototype.exec = async function slowExec(this: unknown, ...args: unknown[]) {
    await wait();
    return (exec as (...a: unknown[]) => Promise<unknown>).apply(this, args);
  } as typeof exec;
  mongoose.Model.prototype.save = async function slowSave(this: unknown, ...args: unknown[]) {
    await wait();
    return (save as (...a: unknown[]) => Promise<unknown>).apply(this, args);
  } as typeof save;
  return () => { mongoose.Query.prototype.exec = exec; mongoose.Model.prototype.save = save; };
}

async function harness() {
  const { registerRecordingHandlers } = await import('../handlers/recordingHandlers');
  const broadcasts: Array<{ event: string; data: unknown }> = [];
  const room = { emit: (event: string, data: unknown) => { broadcasts.push({ event, data }); } };
  const io = { to: () => room, in: () => ({ fetchSockets: async () => [], emit: room.emit }) };
  /** Presses Record as `userId`: the answer, when it came, and the handler's whole run (bookkeeping included). */
  const press = (userId: string, sessionId: string) => {
    const s = fakeSocket(userId);
    registerRecordingHandlers(io as never, s.socket as never);
    const sent = Date.now();
    let answeredMs = -1;
    let resolveAck: (a: Ack) => void = () => undefined;
    const acked = new Promise<Ack>((r) => { resolveAck = r; });
    const done = s.handlers.get('start-recording')?.({ sessionId, recommendedQuality: { videoQuality: '720p', audioQuality: 'high' } }, (r) => {
      answeredMs = Date.now() - sent;
      resolveAck(r as Ack);
    }) ?? Promise.resolve();
    return { acked, done, answeredMs: () => answeredMs, emitted: s.emitted, sent };
  };
  return { press, broadcasts };
}

async function seed() {
  const mongoose = (await import('mongoose')).default;
  const db = mongoose.connection.db;
  if (!db) throw new Error('no database');
  const id = () => new mongoose.Types.ObjectId();
  const later = new Date(Date.now() + 10 * 86_400_000);
  const users = { host: id(), guest: id(), lapsed: id() };
  await db.collection('users').insertMany([
    { _id: users.host, email: `fast-host-${users.host}@test.local`, name: 'Host', trialEndsAt: later },
    { _id: users.guest, email: `fast-guest-${users.guest}@test.local`, name: 'Guest', trialEndsAt: later },
    { _id: users.lapsed, email: `fast-lapsed-${users.lapsed}@test.local`, name: 'Lapsed', trialEndsAt: new Date(Date.now() - 86_400_000) },
  ]);
  // Consent rows from many other sessions: before the index every session's lookup read all of them.
  await db.collection('consents').insertMany(Array.from({ length: 5000 }, () => ({
    sessionId: id(), userId: id(), hostId: id(), role: 'guest', name: 'Someone', textVersion: 'v', text: 't', recordingIds: [], via: 'join', createdAt: new Date(),
  })));
  const session = async (hostId: Types.ObjectId, extra: Record<string, unknown> = {}) => {
    const show = id();
    const sid = id();
    await db.collection('projects').insertOne({ _id: show, userId: hostId, name: 'Show' });
    await db.collection('sessions').insertOne({ _id: sid, userId: hostId, projectId: show, name: 'Take', shareToken: `fast-${sid}`, recordingTakes: [],
      date: new Date(), startTime: '10:00', endTime: '11:00', status: 'active', recordingActive: false, stage: [], crew: [], ...extra });
    return String(sid);
  };
  const guestCrew = [{ userId: users.guest, name: 'Sam', role: 'guest', joinedAt: new Date() }];
  return {
    db, users,
    open: await session(users.host, { crew: guestCrew }),
    double: await session(users.host),
    blocked: await session(users.host, { crew: guestCrew, stage: [users.guest] }),
    lapsed: await session(users.lapsed),
  };
}

async function main(): Promise<void> {
  await openCheckDb('take-start-fast');
  const mongoose = (await import('mongoose')).default;
  // Every model the handler reaches is compiled and its indexes built before the clock runs (a fresh check
  // database builds them on first use, which is not what a press costs on a running server).
  const { press } = await harness();
  await import('../../models/Consent');
  await Promise.all(Object.values(mongoose.connection.models).map((m) => m.init().catch(() => undefined)));
  const s = await seed();
  const oid = (x: string) => new mongoose.Types.ObjectId(x);

  // A session's records (the take's consent log, the gate's $in): an index led by sessionId, never a collection scan.
  const plan = await s.db.collection('consents').find({ sessionId: oid(s.open) }).explain('queryPlanner') as { queryPlanner: { winningPlan: unknown } };
  const planText = JSON.stringify(plan.queryPlanner.winningPlan);
  t('Consent lookups by session use an index led by sessionId', /"keyPattern":\{"sessionId":1/.test(planText), plan.queryPlanner.winningPlan);

  const undo = await slowDatabase();
  try {
    // The host's first press, with a guest backstage in the crew.
    const host = press(String(s.users.host), s.open);
    const ack = await host.acked;
    t('the take started', ack.ok === true && typeof ack.recordingId === 'string', ack);
    t(`Record answered within ${BUDGET} slowed round trips (${BUDGET * SLOW_MS} ms)`, host.answeredMs() <= BUDGET * SLOW_MS, { answeredMs: host.answeredMs(), roundTrips: +(host.answeredMs() / SLOW_MS).toFixed(1) });
    await host.done;
    const total = Date.now() - host.sent;
    t('the bookkeeping ran after the answer', total > host.answeredMs(), { answeredMs: host.answeredMs(), doneMs: total });
    const consent = await s.db.collection('consents').findOne({ sessionId: oid(s.open), userId: s.users.host });
    t('the host\'s consent record was made, with this take on it', consent?.role === 'host' && (consent.recordingIds as string[]).includes(String(ack.recordingId)), consent?.recordingIds);
    const rec = await s.db.collection('recordings').findOne({ sessionId: oid(s.open), tempRecordingId: ack.recordingId });
    t('the take\'s Recording is bound to the session', Boolean(rec));
    const sess = await s.db.collection('sessions').findOne({ _id: oid(s.open) });
    t('the session runs this take, dated at the answer', sess?.recordingActive === true && sess.activeRecordingId === ack.recordingId && (sess.recordingStartTime as Date).getTime() === ack.recordingStartTime);
    t('its selection was stamped', (sess?.recordingTakes as Array<{ takeId: string }>).some((x) => x.takeId === ack.recordingId));

    // A guest pressing Record in the same show gets nothing.
    const guest = press(String(s.users.guest), s.open);
    const gAck = await guest.acked;
    await guest.done;
    t('a guest cannot start or name a take', gAck.ok === false && !gAck.recordingId, gAck);

    // A double click: two presses at once make one take.
    const a = press(String(s.users.host), s.double);
    const b = press(String(s.users.host), s.double);
    const [aAck, bAck] = await Promise.all([a.acked, b.acked]);
    await Promise.all([a.done, b.done]);
    const takes = await s.db.collection('recordings').countDocuments({ sessionId: oid(s.double) });
    t('a double click makes one take, and both presses get its id', aAck.ok && bAck.ok && aAck.recordingId === bAck.recordingId && takes === 1, { a: aAck.recordingId, b: bAck.recordingId, takes });

    // A guest on stage who has not agreed blocks the take.
    const blocked = press(String(s.users.host), s.blocked);
    const blAck = await blocked.acked;
    await blocked.done;
    const blSess = await s.db.collection('sessions').findOne({ _id: oid(s.blocked) });
    const blRecs = await s.db.collection('recordings').countDocuments({ sessionId: oid(s.blocked) });
    const line = blocked.emitted.find((e) => e.event === 'recording-blocked')?.data as { waitingFor?: string[] } | undefined;
    t('consent still refuses: no take, the guest named', blAck.ok === false && /agree to be recorded/.test(blAck.message ?? '') && !blSess?.recordingActive && blRecs === 0
      && line?.waitingFor?.[0] === String(s.users.guest), { blAck, blRecs });

    // A read-only payer (trial ended) records nothing new.
    const lapsed = press(String(s.users.lapsed), s.lapsed);
    const lAck = await lapsed.acked;
    await lapsed.done;
    const lSess = await s.db.collection('sessions').findOne({ _id: oid(s.lapsed) });
    const code = (lapsed.emitted.find((e) => e.event === 'recording-blocked')?.data as { code?: string } | undefined)?.code;
    t('the plan still refuses: read-only payer, no take', lAck.ok === false && !lSess?.recordingActive && code === 'read-only', { lAck, code });
  } finally {
    undo();
  }

  await closeCheckDb();
  process.stdout.write(failed ? `\n${failed} failed\n` : '\nall passed\n');
  process.exit(failed ? 1 : 0);
}

main().catch(async (err: unknown) => {
  process.stdout.write(`FAIL crashed: ${(err as Error).stack ?? String(err)}\n`);
  await closeCheckDb().catch(() => undefined);
  process.exit(1);
});
