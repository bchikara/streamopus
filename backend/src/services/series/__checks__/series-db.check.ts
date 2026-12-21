/**
 * Repeating bookings and the post-show recap against a real Mongo
 * (services/series/*, services/recap/*):
 *
 * - booking a weekly series makes the next 4 dates as sessions of the show, each with its own
 *   join link and the invite times copied (so reminders go), and emails one invite per guest
 *   whose calendar file has an RRULE; two passes at once never make a date twice
 * - the series link opens the next date; a producer link gets that date's producer link
 * - "this one": a moved date is an override (RECURRENCE-ID) for the series' people
 * - cancelling one date: an EXDATE, a CANCEL of that date, and the window makes the next date
 * - "this and following" from the third date: the old series ends the day before, a new series
 *   takes over the dates already made (same join links) at the new time, and the old link follows
 * - cancelling the whole series: every date to come cancelled, one CANCEL of the event
 * - a series whose show is gone makes no more dates
 * - security review: resetting a date's link retires the series link (old tokens join nothing);
 *   a series whose booker was removed from the workspace stops and makes no more dates
 * - "Streams to" on a series: every date gets the setup, only the booker's own, never a meeting;
 *   "this and following" moves or clears it on those dates only; a deleted setup is not carried on
 * - the recap: people, a live upload bar from the kept report, a saved person, clips found; only this
 *   run of the session (since startedAt): an earlier run's failed part or unfinished piece is left out
 * - the run start (Session.startedAt) stays while the session is live and is new after it ended
 *
 *   run:   npx tsx src/services/series/__checks__/series-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI's server, default localhost:27017). Uses its own
 *          database (utils/__checks__/checkDb) and its own throwaway redis-server; mail goes to a
 *          throwaway outbox folder, never sent.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

const outbox = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-series-outbox-'));
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = outbox;
process.env.MONGODB_URI = checkDbUri('series');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function freePort(): Promise<number> {
  return new Promise((resolve) => { const srv = net.createServer(); srv.listen(0, '127.0.0.1', () => { const port = (srv.address() as net.AddressInfo).port; srv.close(() => resolve(port)); }); });
}

async function throwawayRedis(): Promise<ChildProcess> {
  if (spawnSync('redis-server', ['--version']).status !== 0) throw new Error('redis-server is not installed; this check never uses a shared Redis');
  const port = await freePort();
  const child = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.REDIS_PORT = String(port);
  for (let i = 0; i < 50; i++) {
    const up = await new Promise<boolean>((r) => { const s = net.connect(port, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); });
    if (up) return child;
    await pause(100);
  }
  throw new Error('throwaway redis did not start');
}

interface Mail { to: string; subject: string; icalEvent?: { method: string; content: string } }
function mails(): Mail[] {
  return fs.readdirSync(outbox).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(outbox, f), 'utf8')) as Mail);
}
const clearMail = () => { for (const f of fs.readdirSync(outbox)) fs.rmSync(path.join(outbox, f), { recursive: true, force: true }); };
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);

async function seriesPart(userId: mongoose.Types.ObjectId, projectId: mongoose.Types.ObjectId): Promise<void> {
  const { default: Session } = await import('../../../models/Session');
  const { SessionSeries } = await import('../../../models/SessionSeries');
  const { createSeries, editFollowing, cancelSeries } = await import('../seriesService');
  const { fillSeries } = await import('../occurrences');
  const { occurrenceTokenFor } = await import('../seriesLink');
  const { planBookingEmails, bookingBefore, slotKey } = await import('../../bookingChanges');
  const { splitBySeries, afterOccurrenceChange } = await import('../occurrenceChanges');

  // Next Tuesday at least two days out, so every date is ahead.
  let start = Date.now() + 2 * 86_400_000;
  while (new Date(start).getUTCDay() !== 2) start += 86_400_000;
  const first = ymd(start);
  const { series, sessions } = await createSeries(String(userId), String(projectId), {
    name: 'The Weekly', date: first, startTime: '10:00', endTime: '11:00', timezone: 'America/New_York',
    invitees: [{ email: 'sam@example.test', role: 'guest' }, { email: 'pat@example.test', role: 'producer' }], repeat: { freq: 'weekly', count: 10 },
  });
  check(sessions.length === 4, 'four dates made ahead', sessions.length);
  check(new Set(sessions.map((s) => s.shareToken)).size === 4 && sessions.every((s) => String(s.projectId) === String(projectId)), 'each date its own join link, all in the show');
  check(sessions.map((s) => s.seriesDate).join() === [0, 1, 2, 3].map((i) => ymd(start + i * 7 * 86_400_000)).join(), 'weekly days', sessions.map((s) => s.seriesDate));
  check(sessions.every((s) => s.invitees.length === 2 && s.invitees.every((i) => i.invitedAt)), 'invite times copied to each date (reminders go per date)');
  const invites = mails();
  check(invites.length === 2 && invites.every((m) => /RRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=TU;COUNT=10/.test(m.icalEvent?.content.replace(/\r\n /g, '') ?? '')), 'one invite per person, with an RRULE', invites.map((m) => m.icalEvent?.content.slice(0, 80)));
  check(invites.some((m) => m.to === 'sam@example.test' && m.icalEvent?.content.replace(/\r\n /g, '').includes(`/join/${series.shareToken}`)), 'the guest calendar names the series link');

  await Promise.all([fillSeries(series._id as mongoose.Types.ObjectId), fillSeries(series._id as mongoose.Types.ObjectId)]);
  check((await Session.countDocuments({ seriesId: series._id })) === 4, 'two passes at once make nothing twice');

  check((await occurrenceTokenFor(series.shareToken)) === sessions[0].shareToken, 'series link opens the next date');
  await SessionSeries.updateOne({ _id: series._id }, { $set: { producerToken: 'producer-series-token-1' } });
  const prodToken = await occurrenceTokenFor('producer-series-token-1');
  check(Boolean(prodToken) && prodToken === (await Session.findById(sessions[0]._id).lean<{ producerToken?: string }>())?.producerToken, 'series producer link gets that date its producer link');

  // "This one": move the second date to 12:00.
  clearMail();
  const second = await Session.findById(sessions[1]._id);
  if (!second) throw new Error('second date missing');
  const before = bookingBefore(second);
  second.startTime = '12:00'; second.endTime = '13:00'; second.seriesDetached = true;
  await second.save();
  const split = await splitBySeries(second, planBookingEmails(before, { slot: slotKey(second), status: second.status, invitees: second.invitees }));
  if (split.series && split.seriesPlan) await afterOccurrenceChange(split.series, second, split.seriesPlan);
  const moved = mails();
  check(moved.length === 2 && moved.every((m) => /RECURRENCE-ID;TZID=America\/New_York:\d{8}T100000/.test(m.icalEvent?.content ?? '') && !/RRULE/.test(m.icalEvent?.content ?? '')), 'a moved date is an override of the series event', moved.map((m) => m.icalEvent?.content));

  // Cancel the first date.
  clearMail();
  const one = await Session.findById(sessions[0]._id);
  if (!one) throw new Error('first date missing');
  const b1 = bookingBefore(one);
  one.status = 'cancelled';
  await one.save();
  const s1 = await splitBySeries(one, planBookingEmails(b1, { slot: slotKey(one), status: 'cancelled', invitees: one.invitees }));
  if (s1.series && s1.seriesPlan) await afterOccurrenceChange(s1.series, one, s1.seriesPlan);
  check(mails().every((m) => m.icalEvent?.method === 'CANCEL' && /RECURRENCE-ID/.test(m.icalEvent.content)) && mails().length === 2, 'cancelling one date: a CANCEL of that date');
  const afterCancel = await SessionSeries.findById(series._id);
  check(Boolean(afterCancel?.exdates.includes(first)), 'the cancelled date is an EXDATE');
  check((await Session.countDocuments({ seriesId: series._id, status: 'scheduled' })) === 4, 'the window makes the next date');
  check((await occurrenceTokenFor(series.shareToken)) === sessions[1].shareToken, 'series link now opens the second date');

  // "This and following" from the third date: 15:00, and a new guest.
  clearMail();
  const third = await Session.findById(sessions[2]._id);
  const fresh = await SessionSeries.findById(series._id);
  if (!third || !fresh) throw new Error('third date missing');
  const next = await editFollowing(fresh, third, { startTime: '15:00', endTime: '16:00', invitees: [{ email: 'sam@example.test', role: 'guest' }, { email: 'pat@example.test', role: 'producer' }, { email: 'new@example.test', role: 'guest' }] });
  const old = await SessionSeries.findById(series._id);
  check(String(next._id) !== String(series._id) && old?.rule.count === 2, 'old series ends before the split date', old?.rule);
  check(next.rule.startDate === third.seriesDate && next.rule.count === 8 && next.startTime === '15:00', 'new series from the split date', next.rule);
  const movedOver = await Session.findById(third._id);
  check(String(movedOver?.seriesId) === String(next._id) && movedOver?.startTime === '15:00' && movedOver?.shareToken === third.shareToken && movedOver?.seriesIndex === 0, 'dates already made move over with their links', movedOver);
  check((await Session.countDocuments({ seriesId: next._id, status: 'scheduled' })) === 4, 'new series topped up to 4');
  const splitMail = mails();
  check(splitMail.some((m) => m.to === 'new@example.test' && /COUNT=8/.test(m.icalEvent?.content ?? '')) && splitMail.some((m) => m.to === 'sam@example.test' && /COUNT=2/.test(m.icalEvent?.content ?? '')), 'old event shortened, new event sent', splitMail.map((m) => [m.to, m.icalEvent?.content.match(/COUNT=\d+/)?.[0]]));
  check((await occurrenceTokenFor(series.shareToken)) === sessions[1].shareToken, 'old link still opens its own next date');

  // Cancel the whole new series.
  clearMail();
  const n = await cancelSeries(next);
  check(n === 4 && (await Session.countDocuments({ seriesId: next._id, status: 'scheduled' })) === 0, 'whole series cancelled', n);
  check(mails().length === 3 && mails().every((m) => m.icalEvent?.method === 'CANCEL' && !/RECURRENCE-ID/.test(m.icalEvent.content)), 'one CANCEL of the event per person');
  check((await occurrenceTokenFor(next.shareToken)) === null, 'a cancelled series link opens nothing');

  // A show deleted: no more dates.
  const { Project } = await import('../../../models/Project');
  const p2 = await Project.collection.insertOne({ name: 'Gone', userId, createdAt: new Date(), updatedAt: new Date() });
  const gone = await createSeries(String(userId), String(p2.insertedId), { name: 'Gone show', date: first, startTime: '09:00', endTime: '10:00', timezone: 'UTC', repeat: { freq: 'monthly', count: 6 } });
  await Project.collection.deleteOne({ _id: p2.insertedId });
  await Session.deleteMany({ seriesId: gone.series._id });
  await fillSeries(gone.series._id as mongoose.Types.ObjectId);
  check((await Session.countDocuments({ seriesId: gone.series._id })) === 0 && (await SessionSeries.findById(gone.series._id))?.status === 'cancelled', 'a series of a deleted show stops');
}

async function securityPart(userId: mongoose.Types.ObjectId, projectId: mongoose.Types.ObjectId): Promise<void> {
  const { default: Session } = await import('../../../models/Session');
  const { SessionSeries } = await import('../../../models/SessionSeries');
  const { Project } = await import('../../../models/Project');
  const { Workspace } = await import('../../../models/Workspace');
  const { createSeries } = await import('../seriesService');
  const { fillSeries, stillAllowed } = await import('../occurrences');
  const { occurrenceTokenFor, resolveJoinToken, rotateSeriesLinks } = await import('../seriesLink');
  const { findByLinkToken } = await import('../../../controllers/sessionEntryController');
  let start = Date.now() + 2 * 86_400_000;
  while (new Date(start).getUTCDay() !== 4) start += 86_400_000;

  // Resetting one date's link retires the series link: neither old token joins, the new ones do.
  const { series, sessions } = await createSeries(String(userId), String(projectId), { name: 'Reset me', date: ymd(start), startTime: '10:00', endTime: '11:00', timezone: 'UTC', repeat: { freq: 'weekly', count: 6 } });
  const oldSeriesToken = series.shareToken;
  const oldDateToken = sessions[0].shareToken;
  check((await resolveJoinToken(oldSeriesToken)) === oldDateToken, 'before the reset the series link opens the first date');
  await Session.updateOne({ _id: sessions[0]._id }, { $set: { shareToken: 'fresh-date-token-1' } });
  await rotateSeriesLinks(series._id as mongoose.Types.ObjectId, 'guest');
  check((await occurrenceTokenFor(oldSeriesToken)) === null, 'the old series link no longer opens any date');
  check((await findByLinkToken(await resolveJoinToken(oldSeriesToken))) === null && (await findByLinkToken(oldDateToken)) === null, 'neither old token finds a session to join');
  const rotated = await SessionSeries.findById(series._id);
  check(Boolean(rotated) && rotated?.shareToken !== oldSeriesToken && (await resolveJoinToken(String(rotated?.shareToken))) === 'fresh-date-token-1', 'the new series link opens the date with its new link');

  // The real routes: POST /api/sessions/:id/invite-links/reset on a date, then GET /api/sessions/join/:token.
  const { resetInviteLink } = await import('../../../controllers/sessionEntryController');
  const { joinByToken } = await import('../../../controllers/sessionController');
  const call = async (handler: (req: never, res: never) => Promise<void>, req: Record<string, unknown>) => {
    const out: { status: number; body: Record<string, unknown> } = { status: 200, body: {} };
    const res = { status(code: number) { out.status = code; return res; }, json(b: Record<string, unknown>) { out.body = b; return res; }, setHeader() { return res; } };
    await handler(req as never, res as never);
    return out;
  };
  const viaRoute = await createSeries(String(userId), String(projectId), { name: 'Route reset', date: ymd(start), startTime: '12:00', endTime: '13:00', timezone: 'UTC', repeat: { freq: 'weekly', count: 4 } });
  const seriesBefore = viaRoute.series.shareToken;
  const dateBefore = viaRoute.sessions[0].shareToken;
  check((await call(joinByToken, { params: { token: seriesBefore } })).status === 200, 'route: the series link joins before the reset');
  const reset = await call(resetInviteLink, { params: { id: String(viaRoute.sessions[0]._id) }, body: { which: 'guest' }, user: { userId: String(userId) } });
  check(reset.status === 200 && reset.body.seriesLinkReset === true, 'route: resetting a date says the series link was reset too', reset);
  const oldSeries = await call(joinByToken, { params: { token: seriesBefore } });
  const oldDate = await call(joinByToken, { params: { token: dateBefore } });
  check(oldSeries.status === 404 && oldDate.status === 404, 'route: the old series and date tokens join nothing', [oldSeries.status, oldDate.status]);
  const newSeries = String((await SessionSeries.findById(viaRoute.series._id))?.shareToken);
  const joined = await call(joinByToken, { params: { token: newSeries } });
  check(joined.status === 200 && (joined.body.session as { id?: string })?.id === String(viaRoute.sessions[0]._id), 'route: the new series link joins the date', joined.status);
  check((await call(joinByToken, { params: { token: String(reset.body.guest) } })).status === 200, 'route: the new date link joins');

  // The booker removed from the workspace: no more dates, the series stops, and their edit is refused.
  const owner = new mongoose.Types.ObjectId();
  const ws = await Workspace.collection.insertOne({ name: 'Team', ownerId: owner, members: [{ userId, role: 'editor', joinedAt: new Date() }], createdAt: new Date(), updatedAt: new Date() });
  const teamShow = await Project.collection.insertOne({ name: 'Team show', userId: owner, workspaceId: ws.insertedId, createdAt: new Date(), updatedAt: new Date() });
  const team = await createSeries(String(userId), String(teamShow.insertedId), { name: 'Team weekly', date: ymd(start), startTime: '09:00', endTime: '10:00', timezone: 'UTC', repeat: { freq: 'weekly', count: 10 } });
  check(team.sessions.length === 4, 'a member books a series in the team show');
  await Workspace.collection.updateOne({ _id: ws.insertedId }, { $set: { members: [] } });
  await Session.updateOne({ _id: team.sessions[3]._id }, { $set: { status: 'cancelled' } });
  await fillSeries(team.series._id as mongoose.Types.ObjectId);
  const stopped = await SessionSeries.findById(team.series._id);
  check(stopped?.status === 'cancelled' && (await Session.countDocuments({ seriesId: team.series._id })) === 4, "a removed member's series makes no more dates and stops", stopped?.status);
  check((await Session.countDocuments({ seriesId: team.series._id, status: 'scheduled' })) === 0, 'its dates to come are called off');
  check(!(await stillAllowed(team.series)), 'their edits are refused (the routes ask the same rule)');
}

/** "Streams to" on a series (ux-booking-series-setup): every date gets it, only the booker's own setups, never a meeting. */
async function setupPart(userId: mongoose.Types.ObjectId, projectId: mongoose.Types.ObjectId): Promise<void> {
  const { default: Session } = await import('../../../models/Session');
  const { default: Setup } = await import('../../../models/Setup');
  const { createSeries, editFollowing, SeriesInputError } = await import('../seriesService');
  const { fillSeries } = await import('../occurrences');
  const mine = await Setup.create({ userId, name: 'My stream', destinations: [] });
  const other = await Setup.create({ userId: new mongoose.Types.ObjectId(), name: 'Not mine', destinations: [] });
  const later = await Setup.create({ userId, name: 'Second stream', destinations: [] });
  let start = Date.now() + 2 * 86_400_000;
  while (new Date(start).getUTCDay() !== 4) start += 86_400_000;
  const base = { date: ymd(start), startTime: '15:00', endTime: '16:00', timezone: 'UTC', repeat: { freq: 'weekly', count: 8 } };
  const setupOf = (s: { live?: { setupId?: unknown } }) => (s.live?.setupId ? String(s.live.setupId) : '');
  const refused = async (body: Record<string, unknown>): Promise<string> => {
    try { await createSeries(String(userId), String(projectId), body); return ''; } catch (e) { return e instanceof SeriesInputError ? e.message : `other: ${(e as Error).message}`; }
  };

  const { series, sessions } = await createSeries(String(userId), String(projectId), { ...base, name: 'Streamed weekly', setupId: String(mine._id) });
  check(String(series.setupId) === String(mine._id), 'the series keeps its setup');
  check(sessions.length === 4 && sessions.every((s) => setupOf(s) === String(mine._id)), 'every date made streams to it', sessions.map(setupOf));
  check((await refused({ ...base, name: 'Someone else', setupId: String(other._id) })) === 'That setup was not found.', "another person's setup is refused");
  check((await refused({ ...base, name: 'A meeting', kind: 'meeting', setupId: String(mine._id) })) === 'A meeting does not stream.', 'a meeting never streams');
  check((await refused({ ...base, name: 'Bad id', setupId: 'nope' })) === 'Pick one of your setups.', 'a bad id is refused');

  // "This and following" from the first date changes it in place: every open date takes the new setup.
  const first = await Session.findById(sessions[0]._id);
  if (!first) throw new Error('first date missing');
  const same = await editFollowing(series, first, { setupId: String(later._id) });
  const dates = await Session.find({ seriesId: same._id, status: 'scheduled' }).sort({ seriesIndex: 1 });
  check(String(same.setupId) === String(later._id) && dates.length === 4 && dates.every((s) => setupOf(s) === String(later._id)), 'editing the series moves every date', dates.map(setupOf));

  // An edit that does not name it leaves the dates alone, even one set on its own ("this one").
  await Session.updateOne({ _id: dates[1]._id }, { $set: { 'live.setupId': mine._id } });
  const again = await Session.findById(dates[0]._id);
  if (!again) throw new Error('first date missing');
  await editFollowing(same, again, { name: 'Streamed weekly (renamed)' });
  check(setupOf((await Session.findById(dates[1]._id).lean()) ?? {}) === String(mine._id), 'an edit without "Streams to" keeps a date its own setup');

  // From a later date: the new series carries the setup; clearing it clears those dates.
  const third = await Session.findById(dates[2]._id);
  if (!third) throw new Error('third date missing');
  const next = await editFollowing(same, third, { setupId: '' });
  const tail = await Session.find({ seriesId: next._id, status: 'scheduled' });
  check(!next.setupId && tail.length > 0 && tail.every((s) => !setupOf(s)), 'clearing it from a date on clears those dates', tail.map(setupOf));
  check(setupOf((await Session.findById(dates[0]._id).lean()) ?? {}) === String(later._id), 'dates before keep theirs');
  const second = await Session.findById(dates[1]._id);
  if (!second) throw new Error('second date missing');
  const editRefusal = await editFollowing(same, second, { setupId: String(other._id) }).then(() => '', (e: Error) => e.message);
  check(editRefusal === 'That setup was not found.', "an edit to someone else's setup is refused", editRefusal);

  // A setup deleted after booking: dates made later get none.
  const { series: gone } = await createSeries(String(userId), String(projectId), { ...base, name: 'Deleted setup', setupId: String(mine._id), repeat: { freq: 'weekly', count: 8 } });
  await Setup.deleteOne({ _id: mine._id });
  await Session.updateMany({ seriesId: gone._id, seriesIndex: 0 }, { $set: { status: 'cancelled' } });
  await fillSeries(gone._id as mongoose.Types.ObjectId);
  const made = await Session.findOne({ seriesId: gone._id, seriesIndex: 4 }).lean();
  check(Boolean(made) && !setupOf(made ?? {}), 'a date made after its setup was deleted gets none', made && setupOf(made));
}

async function recapPart(userId: mongoose.Types.ObjectId, projectId: mongoose.Types.ObjectId): Promise<void> {
  const { default: Session } = await import('../../../models/Session');
  const { Recording } = await import('../../../models/Project');
  const { Clip } = await import('../../../models/Clip');
  const { MultipartUpload } = await import('../../../models/MultipartUpload');
  const { sessionRecap } = await import('../../recap/sessionRecap');
  const { keepUploadReport } = await import('../../recap/uploadReports');
  const guest = new mongoose.Types.ObjectId();
  const s = await Session.create({ userId, projectId, name: 'Episode 1', date: new Date(), startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'ended', startedAt: new Date(Date.now() - 1800_000), endedAt: new Date(), crew: [{ userId: guest, name: 'Sam', role: 'guest' }] });
  const rec = await Recording.collection.insertOne({ projectId, sessionId: s._id, tempRecordingId: 'take-1', name: 'Take 1', duration: 1200, status: 'ready', transcriptStatus: 'completed', participants: [], trackIds: [], tracks: [], takeParts: { [String(userId)]: { status: 'ready', at: new Date() } }, createdAt: new Date(), updatedAt: new Date() });
  await MultipartUpload.collection.insertMany([0, 1, 2, 3].map((i) => ({ userId: guest, projectId, sessionId: s._id, recordingClientId: 'take-1', uploadId: `u-${i}`, key: `k${i}`, bucket: 'b', fileName: 'f', fileSize: 1, fileType: 'video', mimeType: 'video/webm', totalParts: 1, completedParts: [], status: i < 1 ? 'completed' : 'uploading', createdAt: new Date(), updatedAt: new Date() })));
  await Clip.collection.insertMany([1, 2, 3].map((i) => ({ recordingId: rec.insertedId, projectId, userId, startSec: i * 10, endSec: i * 10 + 30, score: 70 })));
  // An earlier run of the same session: the server closed the host's part as unfinished, and a piece never finished.
  const before = new Date(Date.now() - 7200_000);
  await Recording.collection.insertOne({ projectId, sessionId: s._id, tempRecordingId: 'take-old', name: 'Old take', duration: 60, status: 'ready', participants: [], trackIds: [], tracks: [], takeParts: { [String(userId)]: { status: 'error', error: "Upload didn't finish", at: before } }, createdAt: before, updatedAt: before });
  await MultipartUpload.collection.insertOne({ userId, projectId, sessionId: s._id, recordingClientId: 'take-old', uploadId: 'u-old', key: 'k-old', bucket: 'b', fileName: 'f', fileSize: 1, fileType: 'video', mimeType: 'video/webm', totalParts: 1, completedParts: [], status: 'uploading', createdAt: before, updatedAt: before });
  let r = await sessionRecap(s);
  const sam = r.people.find((p) => p.name === 'Sam');
  check(r.session.lengthSec === 1800 && r.people.length === 2, 'length and who joined', r.session);
  check(sam?.upload?.state === 'uploading' && sam.upload.percent === 25, 'a guest still uploading, from their pieces', sam?.upload);
  check(r.people.find((p) => p.role === 'host')?.upload?.state === 'saved', 'the host is saved; an earlier run of the session (failed part, unfinished piece) is not this recap', r.people);
  check(r.takes.length === 1, "only this run's takes are listed", r.takes);
  check(r.clips.state === 'ready' && r.clips.count === 3, 'clips found', r.clips);
  check(r.settled === false && r.stream === null, 'still moving; no stream');
  keepUploadReport(String(s._id), String(guest), { phase: 'uploading', percent: 81, secondsLeft: 12 }, Date.now());
  await pause(200);
  r = await sessionRecap(s);
  check(r.people.find((p) => p.name === 'Sam')?.upload?.percent === 81, 'the live report drives the bar', r.people);
  await runStartPart(s._id as mongoose.Types.ObjectId);
}

/** The run's start stays while the session is live (a host refresh), and is new when an ended session goes live again. */
async function runStartPart(sessionId: mongoose.Types.ObjectId): Promise<void> {
  const { default: Session } = await import('../../../models/Session');
  const { default: SessionStateService } = await import('../../SessionStateService');
  const id = String(sessionId);
  const first = new Date(Date.now() - 600_000);
  await Session.updateOne({ _id: sessionId }, { $set: { status: 'active', startedAt: first } });
  await SessionStateService.updateSessionStatus(id, 'active');
  check((await Session.findById(sessionId))?.startedAt?.getTime() === first.getTime(), 'a host rejoining a live session keeps the run start');
  await Session.updateOne({ _id: sessionId }, { $set: { status: 'ended' } });
  await SessionStateService.updateSessionStatus(id, 'active');
  check(((await Session.findById(sessionId))?.startedAt?.getTime() ?? 0) > first.getTime(), 'an ended session going live again starts a new run');
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('series');
  try {
    const { default: Session } = await import('../../../models/Session');
    const { SessionSeries } = await import('../../../models/SessionSeries');
    const { Project } = await import('../../../models/Project');
    await Promise.all([Session.init(), SessionSeries.init()]);
    const userId = new mongoose.Types.ObjectId();
    const { default: User } = await import('../../../models/User');
    await User.collection.insertOne({ _id: userId, name: 'Vee Host', email: 'host@example.test', createdAt: new Date() });
    const p = await Project.collection.insertOne({ name: 'My Show', userId, createdAt: new Date(), updatedAt: new Date() });
    await seriesPart(userId, p.insertedId);
    await securityPart(userId, p.insertedId);
    await setupPart(userId, p.insertedId);
    await recapPart(userId, p.insertedId);
  } finally {
    await closeCheckDb();
    redis.kill();
    fs.rmSync(outbox, { recursive: true, force: true });
  }
  process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { process.stdout.write(`${(e as Error).stack}\n`); process.exit(1); });
