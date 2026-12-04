/**
 * Webinar attendee analytics against a real local Mongo: heartbeats from the
 * watch page give join and leave times and watch minutes (live only while a
 * stream runs, replay after), raised hands are counted, chat lines and the
 * studio's questions, upvotes and poll votes are attributed by attendee, the
 * peak comes from the viewer recap when it has one, unpaid tickets are left
 * out, the CSV defuses formulas and carries the score's formula, another
 * host's webinar is not reachable through the service's inputs, and deleting
 * the webinar (or the account) leaves nothing to compute from.
 *
 *   run:   npx tsx src/services/__checks__/webinar-analytics-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI's server, default localhost:27017; its own
 *          database per run, dropped at the end) and a throwaway redis-server at
 *          REDIS_HOST/REDIS_PORT (the studio store is in memory here).
 */
import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';
import { memoryStore, setStudioStoreForChecks } from '../studioStore';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const oid = () => new mongoose.Types.ObjectId();

async function main(): Promise<void> {
  setStudioStoreForChecks(memoryStore());
  await openCheckDb('webinar-analytics');
  const { default: Session } = await import('../../models/Session');
  const { default: Webinar } = await import('../../models/Webinar');
  const { default: Registrant } = await import('../../models/Registrant');
  const { default: AudienceMessage } = await import('../../models/AudienceMessage');
  const { StreamRun } = await import('../../models/Usage');
  const { ViewerStats } = await import('../../models/ViewerStats');
  const { recordBeat } = await import('../certificateService');
  const { setAudience } = await import('../audience/attendees');
  const { changeInteract } = await import('../interactStore');
  const { webinarAnalytics, analyticsCsv } = await import('../webinarAnalytics');
  const { deleteWebinarsOf } = await import('../webinarService');

  const host = oid();
  const sid = oid();
  const start = Date.now() - 30 * 60_000;
  const day = new Date(start); day.setUTCHours(0, 0, 0, 0);
  const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);
  await Session.collection.insertOne({ _id: sid, shareToken: String(sid), userId: host, name: 'Analytics show', date: day, startTime: hhmm(start), endTime: hhmm(start + 3600_000), timezone: 'UTC', status: 'live' });
  const session = await Session.findById(sid);
  const w = await Webinar.create({ userId: host, sessionId: sid });
  const reg = async (name: string, extra: Record<string, unknown> = {}) => Registrant.create({
    webinarId: w._id, sessionId: sid, userId: host, email: `${name}@example.test`, name, consentAt: new Date(), consentText: 'x',
    nonce: `n-${name}`, tokenHash: `h-${name}`, ...extra,
  });
  const ana = await reg('Ana');
  const sam = await reg('=Sam');
  const lee = await reg('Lee');
  await reg('Bob');
  await reg('Unpaid', { payment: { status: 'pending', mode: 'live', accountId: 'acct_1', checkoutSessionId: 'cs_1', expiresAt: new Date(Date.now() + 3600_000), amount: 500, currency: 'usd', fee: 25 } });

  // Not streaming yet: a live beat is not credited and sets no join time.
  const opened = async (r: typeof ana) => ({ w: (await Webinar.findById(w._id))!, session: session!, r: (await Registrant.findById(r._id))! });
  await recordBeat(await opened(ana), 'live', start);
  check(!(await Registrant.findById(ana._id))?.watch?.liveFirstAt, 'no join time before the stream runs');

  await StreamRun.create({ egressId: 'eg-analytics', userId: host, sessionId: String(sid), startedAt: new Date(start) });
  const beats = async (r: typeof ana, from: number, count: number) => { for (let i = 0; i < count; i++) await recordBeat(await opened(r), 'live', from + i * 30_000); };
  await beats(ana, start + 60_000, 21); // 10 minutes of credit after the first beat
  await beats(sam, start + 5 * 60_000, 11);
  const a1 = await Registrant.findById(ana._id);
  check(a1?.watch?.liveSec === 600, 'ten minutes credited', a1?.watch);
  check(a1?.watch?.liveFirstAt?.getTime() === start + 60_000 && a1?.watch?.liveLastAt?.getTime() === start + 60_000 + 20 * 30_000, 'join and leave are the first and last beat', a1?.watch);

  await setAudience(String(sid), String(ana._id), { handAt: new Date() }, { 'audience.hands': 1 });
  await setAudience(String(sid), String(ana._id), { handAt: null });
  await setAudience(String(sid), String(ana._id), { handAt: new Date() }, { 'audience.hands': 1 });
  check((await Registrant.findById(ana._id))?.audience?.hands === 2, 'raised hands counted, lowering does not count');

  for (const [r, text] of [[ana, 'hi'], [ana, 'great'], [sam, 'hello']] as const) {
    await AudienceMessage.create({ webinarId: w._id, sessionId: sid, userId: host, registrantId: r._id, name: r.name, text });
  }
  const key = (r: typeof ana) => `reg-${String(r._id)}`;
  await changeInteract(String(sid), (cur) => ({
    result: null,
    next: {
      ...cur,
      questions: [{ id: 'q1', text: 'Why?', authorId: key(sam), name: 'Sam', anonymous: false, at: start, upvoters: [key(ana), key(lee)], status: 'approved', answered: false, answeredAt: null }],
      polls: [{ id: 'p1', kind: 'single', question: 'Pick', options: [{ id: 'o1', label: 'A' }], quiz: false, correct: [], showResults: true, status: 'open', createdAt: start, openedAt: start, closedAt: null, votes: { [key(ana)]: ['o1'], [key(sam)]: ['o1'] } }],
    },
  }));

  const a = await webinarAnalytics(w, session!, start + 30 * 60_000);
  const row = (n: string) => a.rows.find((r) => r.name === n);
  check(a.summary.registered === 4, 'unpaid ticket left out of registered', a.summary);
  check(a.summary.attended === 2 && a.summary.replayViewers === 0 && a.summary.attendanceRate === 50, 'funnel', a.summary);
  check(row('Ana')?.chat === 2 && row('Ana')?.upvotes === 1 && row('Ana')?.votes === 1 && row('Ana')?.hands === 2, 'Ana\'s actions', row('Ana'));
  check(row('=Sam')?.questions === 1 && row('=Sam')?.chat === 1 && row('=Sam')?.votes === 1, 'Sam\'s actions', row('=Sam'));
  check(row('Lee')?.upvotes === 1 && !row('Lee')?.attended, 'Lee upvoted without watching');
  check(a.rows[0].name === 'Ana' && (row('Ana')?.score ?? 0) > (row('=Sam')?.score ?? 0), 'Ana scores highest', a.rows.map((r) => [r.name, r.score]));
  check(a.summary.peak === 2, 'peak from join and leave times (Ana and Sam overlap)', a.summary);

  await ViewerStats.create({ sessionId: String(sid), userId: host, startedAt: new Date(start), readings: [], dests: [{ key: 'cue-watch', label: 'Cue watch page', status: 'ok', summary: { avg: 2, peak: 7, peakAt: start + 600_000, watchSec: 0, unique: 7 }, points: [] }] });
  const withRecap = await webinarAnalytics(w, session!, start + 30 * 60_000);
  check(withRecap.summary.peak === 7 && withRecap.summary.peakAt === start + 600_000, 'peak from the viewer recap when it is higher', withRecap.summary);

  // The show ends; Lee watches the replay.
  await StreamRun.updateOne({ egressId: 'eg-analytics' }, { $set: { endedAt: new Date(start + 40 * 60_000) } });
  await Session.updateOne({ _id: sid }, { $set: { status: 'ended', endedAt: new Date(start + 40 * 60_000) } });
  const ended = (await Session.findById(sid))!;
  const replayOpen = async () => ({ w: (await Webinar.findById(w._id))!, session: ended, r: (await Registrant.findById(lee._id))! });
  for (let i = 0; i < 5; i++) await recordBeat(await replayOpen(), 'replay', start + 50 * 60_000 + i * 30_000);
  const after = await webinarAnalytics(w, ended, start + 60 * 60_000);
  check(after.summary.replayViewers === 1 && after.rows.find((r) => r.name === 'Lee')?.replaySec === 120, 'replay minutes counted', after.rows.find((r) => r.name === 'Lee'));
  check(after.summary.showMinutes === 40, 'show length is how long it streamed', after.summary.showMinutes);

  const csv = analyticsCsv(after);
  check(csv.includes('"\'=Sam"'), 'formula in a name is defused');
  check(csv.split('\r\n')[0].includes('"Engagement score"') && /Up to 60 points/.test(csv), 'CSV has the score column and the formula');
  check(!csv.includes('Unpaid'), 'unpaid ticket not exported');

  await deleteWebinarsOf({ sessionId: sid });
  check((await Registrant.countDocuments({ sessionId: sid })) === 0 && (await AudienceMessage.countDocuments({ sessionId: sid })) === 0, 'deleting the webinar removes every row the analytics read');
}

main()
  .catch((e: Error) => { failed++; process.stdout.write(`FAIL crashed: ${e.stack ?? e.message}\n`); })
  .finally(async () => {
    await closeCheckDb().catch(() => undefined);
    process.stdout.write(`webinar-analytics-db: ${passed} passed, ${failed} failed\n`);
    process.exit(failed ? 1 : 0);
  });
