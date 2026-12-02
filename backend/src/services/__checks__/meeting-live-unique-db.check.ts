/**
 * One live meeting per session, across backend instances (models/Meeting.ts
 * ONE_LIVE_INDEX, services/meetingLive.ts createLiveMeeting,
 * services/meetingLiveDedupe.ts). Against a real Mongo:
 *
 * - the unique partial index exists and only covers live meetings
 * - two creates racing through two separate connections (as two instances
 *   would) give one live meeting, and both callers get that one
 * - an ended meeting does not block the next live one
 * - the start-up migration merges duplicates made before the index (lines
 *   re-timed to the kept meeting's start, people joined) and builds the index
 *
 *   run:   REDIS_PORT=<throwaway> npx tsx src/services/__checks__/meeting-live-unique-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI's server, default localhost:27017)
 *          and Redis (modules the meeting service loads connect to it). Uses a
 *          database of its own (utils/__checks__/checkDb), dropped at the end:
 *          the check empties every meeting and runs the start-up migration
 *          over all of them, which on a shared database took another run's.
 */
import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail).slice(0, 400)}`}\n`);
}

const URI = checkDbUri('meeting-live-unique');
const oid = () => new mongoose.Types.ObjectId();

async function main(): Promise<void> {
  await openCheckDb('meeting-live-unique');
  const { default: Meeting, MeetingSchema, ONE_LIVE_INDEX } = await import('../../models/Meeting');
  const { createLiveMeeting } = await import('../meetingLive');
  const { settleDuplicateLiveMeetings, mergeLines } = await import('../meetingLiveDedupe');
  await Meeting.deleteMany({});
  await Meeting.init();

  const idx = (await Meeting.collection.indexes()).find((i) => i.name === ONE_LIVE_INDEX);
  check(Boolean(idx?.unique), 'index is unique', idx);
  check(JSON.stringify(idx?.partialFilterExpression) === JSON.stringify({ status: 'live' }), 'index covers live meetings only', idx);

  // Two instances: separate connections, separate model objects, no shared memory.
  const c1 = await mongoose.createConnection(URI).asPromise();
  const c2 = await mongoose.createConnection(URI).asPromise();
  const M1 = c1.model('Meeting', MeetingSchema);
  const M2 = c2.model('Meeting', MeetingSchema);
  const userId = oid();
  const ROUNDS = 25;
  let sameAnswer = 0;
  for (let i = 0; i < ROUNDS; i++) {
    const sessionId = oid();
    const f = { sessionId, userId, name: `Race ${i}` };
    const [a, b] = await Promise.all([createLiveMeeting(M1, f), createLiveMeeting(M2, f)]);
    if (String(a._id) === String(b._id)) sameAnswer++;
    const live = await Meeting.countDocuments({ sessionId, status: 'live' });
    check(live === 1, `round ${i}: one live meeting`, live);
  }
  check(sameAnswer === ROUNDS, 'both callers get the same meeting every round', { sameAnswer, ROUNDS });

  // Three at once, through both connections and the default one.
  const s3 = oid();
  const three = await Promise.all([M1, M2, Meeting, M1].map((M) => createLiveMeeting(M, { sessionId: s3, userId, name: 'Four' })));
  check(new Set(three.map((m) => String(m._id))).size === 1, 'four racing creates share one meeting');
  check(await Meeting.countDocuments({ sessionId: s3, status: 'live' }) === 1, 'four racing creates leave one live meeting');

  // Ended meetings are outside the index: the next meeting of the session starts.
  await Meeting.updateOne({ sessionId: s3, status: 'live' }, { $set: { status: 'ended', endedAt: new Date() } });
  const next = await createLiveMeeting(M2, { sessionId: s3, userId, name: 'Again' });
  check(next.status === 'live' && String(next._id) !== String(three[0]._id), 'a new live meeting after the last ended');
  check(await Meeting.countDocuments({ sessionId: s3 }) === 2, 'ended + live for one session allowed');

  // Data from before the index: duplicates exist, the index cannot be built until they are settled.
  await Meeting.collection.dropIndex(ONE_LIVE_INDEX);
  const dupSession = oid();
  const t0 = new Date('2026-11-30T10:00:00Z');
  const t1 = new Date(t0.getTime() + 1);
  const t2 = new Date(t0.getTime() + 5000);
  const line = (id: string, who: string, startMs: number) => ({ id, userId: who, name: who, startMs, endMs: startMs + 900, text: id });
  await Meeting.collection.insertMany([
    { sessionId: dupSession, userId, name: 'Dup', status: 'live', startedAt: t1, lines: [line('b1', 'sam', 100)], people: [{ userId: 'sam', name: 'sam' }], optedOut: ['x'], pauses: [], sharedWith: [], unremembered: [] },
    { sessionId: dupSession, userId, name: 'Dup', status: 'live', startedAt: t0, lines: [line('a1', 'ana', 50), line('a2', 'ana', 3000)], people: [{ userId: 'ana', name: 'ana' }], optedOut: [], pauses: [], sharedWith: [], unremembered: [] },
    { sessionId: dupSession, userId, name: 'Dup', status: 'live', startedAt: t2, lines: [line('c1', 'sam', 0)], people: [{ userId: 'sam', name: 'sam' }], optedOut: [], pauses: [], sharedWith: [], unremembered: [] },
  ]);
  let buildRefused = false;
  try { await Meeting.collection.createIndex({ sessionId: 1 }, { name: ONE_LIVE_INDEX, unique: true, partialFilterExpression: { status: 'live' } }); } catch { buildRefused = true; }
  check(buildRefused, 'the index build is refused while duplicates exist');

  const removed = await settleDuplicateLiveMeetings();
  check(removed === 2, 'migration removes the two later duplicates', removed);
  const left = await Meeting.find({ sessionId: dupSession }).lean();
  check(left.length === 1 && left[0].status === 'live', 'one live meeting left for the session', left.length);
  const kept = left[0];
  check(kept?.startedAt.getTime() === t0.getTime(), 'the earliest meeting is kept');
  check(JSON.stringify(kept?.lines.map((l) => [l.id, l.startMs])) === JSON.stringify([['a1', 50], ['b1', 101], ['a2', 3000], ['c1', 5000]]), 'lines merged on the kept clock, in order', kept?.lines);
  check(JSON.stringify(kept?.people.map((p) => p.userId).sort()) === JSON.stringify(['ana', 'sam']), 'people joined once each', kept?.people);
  check(JSON.stringify(kept?.optedOut) === JSON.stringify(['x']), 'opt-outs kept', kept?.optedOut);
  check(Boolean((await Meeting.collection.indexes()).find((i) => i.name === ONE_LIVE_INDEX)?.unique), 'index built after the migration');
  check(await settleDuplicateLiveMeetings() === 0, 'a second run changes nothing');

  const base = { _id: oid(), startedAt: t0, paused: false, pauses: [], people: [], optedOut: [], sharedWith: [], memoryOff: [], memoryOn: [], unremembered: [] };
  const merged = mergeLines([{ ...base, lines: [line('k', 'a', 10)] }, { ...base, _id: oid(), startedAt: t1, lines: [line('k', 'a', 9)] }]);
  check(merged.length === 1, 'a line already kept is not copied twice', merged);

  await privacyKept(Meeting, settleDuplicateLiveMeetings);

  await c1.close();
  await c2.close();
}

/**
 * Choices made on a duplicate only survive the merge, the most private one
 * wins, and nothing of a person who asked not to be remembered reaches memory.
 */
async function privacyKept(Meeting: typeof import('../../models/Meeting').default, settle: () => Promise<number>): Promise<void> {
  const { default: User } = await import('../../models/User');
  const { default: MeetingMemory } = await import('../../models/MeetingMemory');
  const { syncMeetingMemory } = await import('../meetingMemory');
  const tag = Date.now().toString(36);
  const names = ['Riya Host', 'Ana Quiet', 'Bob Out', 'Carl Off', 'Dave Stranger', 'Fay Shared', 'Eve Talk'];
  const users = await User.create(names.map((name) => ({ name, email: `${name.split(' ')[0].toLowerCase()}-${tag}@example.test`, provider: 'local', emailVerified: true })));
  const [H, A, B, C, D, F, E] = users.map((u) => String(u._id));
  const sessionId = oid();
  const t0 = new Date(Date.now() - 600_000);
  const t1 = new Date(t0.getTime() + 1000);
  const ln = (id: string, who: string, name: string, startMs: number, endMs: number, text: string) => ({ id, userId: who, name, startMs, endMs, text });
  await Meeting.collection.dropIndex(ONE_LIVE_INDEX_NAME);
  await Meeting.collection.insertMany([
    {
      sessionId, userId: users[0]._id, name: 'Sync', status: 'live', startedAt: t0, paused: false, pauses: [],
      lines: [
        ln('h1', H, 'Riya Host', 0, 900, 'We agreed to ship the beta on Monday.'),
        ln('a1', A, 'Ana Quiet', 100, 1900, "I'm out next week for my surgery."),
        ln('b1', B, 'Bob Out', 2000, 2900, "I'm moving to Berlin next month."),
        ln('a2', A, 'Ana Quiet', 4500, 5400, 'This part was said while paused elsewhere.'),
      ],
      people: [{ userId: H, name: 'Riya Host' }, { userId: A, name: 'Ana Quiet' }, { userId: B, name: 'Bob Out' }],
      optedOut: [], unremembered: [], memoryOff: [], memoryOn: [C, F], sharedWith: [F, 'gone'], shareToken: 'tok-1',
      assistant: { enabled: true, who: 'everyone' }, reminders: [],
    },
    {
      sessionId, userId: users[0]._id, name: 'Sync', status: 'live', startedAt: t1, paused: false, pauses: [{ fromMs: 3000, toMs: 5000 }],
      lines: [ln('e1', E, 'Eve Talk', 100, 900, 'Eve speaking on the other copy.')],
      people: [{ userId: E, name: 'Eve Talk' }],
      optedOut: [B], unremembered: [A], memoryOff: [C], memoryOn: [D], sharedWith: [F],
      assistant: { enabled: false, who: 'everyone' }, reminders: [],
    },
  ]);
  check(await settle() === 1, 'privacy: one duplicate merged');
  const m = await Meeting.findOne({ sessionId }).lean();
  if (!m) { check(false, 'privacy: merged meeting exists'); return; }
  const ids = m.lines.map((l) => l.id);
  check(m.optedOut.includes(B), 'opt-out made only on the duplicate survives', m.optedOut);
  check(!ids.includes('b1') && !m.people.some((p) => p.userId === B), 'no line or name of the opted-out person kept', ids);
  check(m.unremembered.includes(A), '"don\'t remember me" made only on the duplicate survives', m.unremembered);
  check(!ids.includes('a2'), 'a line inside the duplicate\'s pause is dropped', ids);
  check(JSON.stringify(m.pauses) === JSON.stringify([{ fromMs: 4000, toMs: 6000 }]), 'pause re-timed onto the kept clock', m.pauses);
  check(m.lines.find((l) => l.id === 'e1')?.startMs === 1100, 'duplicate lines re-timed', m.lines);
  check(m.memoryOff.includes(C) && !m.memoryOn.includes(C), 'memory off on one copy beats memory on on another', { off: m.memoryOff, on: m.memoryOn });
  check(!m.memoryOn.includes(D), 'memory opt-in dropped for someone who cannot read the meeting', m.memoryOn);
  check(m.memoryOn.includes(F), 'memory opt-in kept for someone the meeting is shared with', m.memoryOn);
  check(JSON.stringify(m.sharedWith) === JSON.stringify([F]), 'shared only with people every copy shared with', m.sharedWith);
  check(m.shareToken === undefined, 'share link off when a copy had it off', m.shareToken);
  check(m.assistant?.enabled === false, 'assistant off when a copy had it off', m.assistant);

  // The meeting ends; memory is built from the merged meeting.
  await Meeting.updateOne({ _id: m._id }, { $set: { status: 'ended', endedAt: new Date() } });
  await syncMeetingMemory(String(m._id));
  const rows = await MeetingMemory.find({ meetingId: m._id }).lean();
  const text = JSON.stringify(rows);
  check(rows.length > 0, 'memory built for the host', rows.length);
  // Attendees are named on the summary as before; their words and facts about them are not kept.
  check(!/surgery|Berlin/.test(text), 'no words of the quiet or opted-out person in memory', rows.map((r) => [r.kind, r.text]));
  check(!rows.some((r) => r.kind === 'person' && (r.about ?? []).some((p) => p.userId === A || p.userId === B)), 'no facts about the quiet or opted-out person', rows.map((r) => r.text));
  check(!/Bob Out/.test(text), 'the opted-out person is not named in memory', text.slice(0, 300));
  await MeetingMemory.deleteMany({ meetingId: m._id });
  await User.deleteMany({ _id: { $in: users.map((u) => u._id) } });
}

const ONE_LIVE_INDEX_NAME = 'one_live_meeting_per_session';

main()
  .catch((e: unknown) => { failed++; process.stdout.write(`FAIL crashed ${(e as Error).stack ?? String(e)}\n`); })
  .finally(async () => {
    await closeCheckDb();
    process.stdout.write(`${passed} passed, ${failed} failed\n`);
    process.exit(failed ? 1 : 0);
  });
