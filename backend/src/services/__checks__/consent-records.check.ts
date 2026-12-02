/**
 * Consent records (services/recordingConsent.ts) against a real local Mongo:
 * a guest's agreement is stored once per session with the exact line and no
 * IP, the host's own record, takes noted on everyone on stage, the data
 * export (given, and the host's log), and account deletion (the guest's
 * records anonymised for the host, the host's own session log deleted).
 *
 *   run:   npx tsx src/services/__checks__/consent-records.check.ts
 *   needs: a local mongod on :27017. Uses a database of its own (utils/__checks__/checkDb) and
 *          made-up ids (no User or Session rows), and removes its rows at the end.
 */
import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const id = () => new mongoose.Types.ObjectId();

async function main(): Promise<void> {
  await openCheckDb('consent-records');
  const { Consent } = await import('../../models/Consent');
  await Consent.init();
  const c = await import('../recordingConsent');
  const { CONSENT_VERSION, ANONYMISED_NAME } = await import('../../utils/recordingConsent');

  const host = id(); const guest = id(); const other = id();
  const sessionA = { _id: id(), userId: host, recordingActive: false, activeRecordingId: undefined };
  const sessionB = { _id: id(), userId: other, recordingActive: true, activeRecordingId: 'rec-running' };
  try {
    const first = await c.recordGuestConsent(sessionA, String(guest), { name: 'Sam', via: 'join', country: 'DE' });
    const again = await c.recordGuestConsent(sessionA, String(guest), { name: 'Sam again', via: 'stage' });
    const row = await Consent.findOne({ sessionId: sessionA._id, userId: guest }).lean();
    check(first && !again && await Consent.countDocuments({ sessionId: sessionA._id, userId: guest }) === 1, 'agreeing twice is one record');
    check(row?.name === 'Sam' && row?.via === 'join' && row?.textVersion === CONSENT_VERSION && row?.country === 'DE', 'first record kept as given', row);
    check(Boolean(row?.text.startsWith('This show is recorded.')) && String(row?.hostId) === String(host), 'exact line and host stored');
    check(!JSON.stringify(row).match(/\d+\.\d+\.\d+\.\d+/), 'no IP address stored');

    const info = await c.consentInfo(sessionA, String(guest));
    check(info.agreed && info.version === CONSENT_VERSION, 'info says agreed');
    check(!(await c.consentInfo(sessionA, String(other))).agreed, 'someone else has not agreed');

    await c.recordGuestConsent(sessionB, String(guest), { name: 'Sam', via: 'stage' });
    const mid = await Consent.findOne({ sessionId: sessionB._id, userId: guest }).lean();
    check(mid?.recordingIds.join() === 'rec-running', 'agreeing mid-take notes the running take', mid?.recordingIds);

    await c.recordHostConsent(sessionA);
    const hostRow = await Consent.findOne({ sessionId: sessionA._id, userId: host }).lean();
    check(hostRow?.role === 'host' && hostRow?.via === 'take-start', 'host record made at take start');

    const agreed = await c.consentedAmong(String(sessionA._id), [String(guest), String(other), 'nope']);
    check(agreed.has(String(guest)) && !agreed.has(String(other)) && agreed.size === 1, 'who agreed, invalid ids ignored');

    await c.attachTake(String(sessionA._id), [String(host), String(guest)], 'rec-1');
    await c.attachTake(String(sessionA._id), [String(host), String(guest)], 'rec-1');
    const withTake = await Consent.findOne({ sessionId: sessionA._id, userId: guest }).lean();
    check(withTake?.recordingIds.join() === 'rec-1', 'take noted once', withTake?.recordingIds);

    const guestExport = await c.consentsForExport(guest);
    check(guestExport.given.length === 2 && guestExport.forMySessions.length === 0, 'guest export: the two they gave');
    const hostExport = await c.consentsForExport(host);
    check(hostExport.given.length === 1 && hostExport.forMySessions.length === 1 && hostExport.forMySessions[0].name === 'Sam', 'host export: own record and the guest log');
    check(!('country' in hostExport.forMySessions[0]), 'host log is minimal (no country)');

    const gone = await c.forgetConsentsOf(guest);
    const left = await Consent.find({ sessionId: { $in: [sessionA._id, sessionB._id] }, role: 'guest' }).lean();
    check(gone.anonymised === 2 && left.length === 2, 'guest deleted: their records stay for the hosts', gone);
    check(left.every((r) => r.userId === null && r.name === ANONYMISED_NAME && !r.country && r.anonymisedAt), 'and are anonymised', left);
    check((await c.consentsForExport(host)).forMySessions[0]?.recordingIds.join() === 'rec-1', 'host log still lists the take');

    const hostGone = await c.forgetConsentsOf(host);
    check(hostGone.deleted === 2 && await Consent.countDocuments({ sessionId: sessionA._id }) === 0, 'host deleted: their session log goes', hostGone);
    check(await Consent.countDocuments({ sessionId: sessionB._id }) === 1, 'another host\'s log is untouched');
  } finally {
    await Consent.deleteMany({ sessionId: { $in: [sessionA._id, sessionB._id] } });
    await closeCheckDb();
  }
  process.stdout.write(`${failed ? 'FAILED' : 'ALL PASS'}: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e: unknown) => {
  process.stdout.write(`FAIL crashed ${(e as Error).message}\n`);
  process.exit(1);
});
