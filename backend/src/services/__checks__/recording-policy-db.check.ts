/**
 * A webinar's recording policy (utils/recordingPolicy.ts) enforced on the
 * server, against a real local Mongo: the pure rules; host-only keeps a
 * producer from starting, stopping, pausing or counting down a take (the
 * socket gate answers 'refused' so the studio can say why) while the host
 * always may and a guest never; turning guests' local copies off refuses their
 * take segments at the upload boundary but never the host's; a session without
 * a webinar records as before; the watch page carries the viewer's own email
 * only with the watermark on; and the host's settings save merges over what is
 * stored.
 *
 *   run:   npx tsx src/services/__checks__/recording-policy-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI's server, default localhost:27017; its own
 *          database per run, dropped at the end) and a throwaway redis-server at
 *          REDIS_HOST/REDIS_PORT.
 */
import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import type { Socket } from 'socket.io';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';
import { mayControlRecording, mayRecordLocally, recordingPolicyOf, recordingPolicyPatch } from '../../utils/recordingPolicy';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

function pure(): void {
  const d = recordingPolicyOf(undefined);
  check(!d.hostOnly && d.guestLocal && !d.watermark, 'defaults record as before');
  const strict = { hostOnly: true, guestLocal: false, watermark: true };
  check(mayControlRecording('host', strict) && !mayControlRecording('producer', strict) && !mayControlRecording('guest', strict), 'host-only');
  check(mayControlRecording('producer', d) && !mayControlRecording('guest', d) && !mayControlRecording(null, d), 'producers run takes by default, guests never');
  check(mayRecordLocally('host', strict) && !mayRecordLocally('guest', strict) && !mayRecordLocally('producer', strict), 'no local copies except the host');
  check(mayRecordLocally('guest', d) && !mayRecordLocally(null, d), 'guests record locally by default; strangers never');
  const p = recordingPolicyPatch({ watermark: true, hostOnly: 'yes', evil: true }, { hostOnly: true });
  check(p !== null && p.watermark && p.hostOnly && p.guestLocal && !('evil' in p), 'patch merges booleans only', p);
  check(recordingPolicyPatch('x', null) === null, 'non-object patch refused');
}

const fakeSocket = (userId: string) => ({ data: { userId } }) as unknown as Socket;

async function main(): Promise<void> {
  pure();
  await openCheckDb('recording-policy');
  const { default: Session } = await import('../../models/Session');
  const { default: Webinar } = await import('../../models/Webinar');
  const { default: Registrant } = await import('../../models/Registrant');
  const { controlsRecording } = await import('../../socket/handlers/access');
  const { refuseLocalCopy } = await import('../../controllers/multipartController');
  const { watchView } = await import('../webinarWatch');

  const host = new mongoose.Types.ObjectId();
  const producer = new mongoose.Types.ObjectId();
  const guest = new mongoose.Types.ObjectId();
  const sid = new mongoose.Types.ObjectId();
  const plain = new mongoose.Types.ObjectId();
  const crew = [{ userId: producer, name: 'Pat', role: 'producer' }, { userId: guest, name: 'Gia', role: 'guest' }];
  const base = { userId: host, name: 'Policy show', date: new Date(Date.now() + 86400000), startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'scheduled', crew };
  await Session.collection.insertMany([{ _id: sid, shareToken: String(sid), ...base }, { _id: plain, shareToken: String(plain), ...base }]);
  const w = await Webinar.create({ userId: host, sessionId: sid });

  const gate = async (who: mongoose.Types.ObjectId, s = sid) => controlsRecording(fakeSocket(String(who)), String(s));
  check(await gate(producer) === 'yes' && await gate(host) === 'yes' && await gate(guest) === 'no', 'default: host and producer run takes, guest does not');

  await Webinar.updateOne({ _id: w._id }, { $set: { recordingPolicy: { hostOnly: true, guestLocal: false, watermark: true } } });
  // A fresh socket each time: roleIn caches the role, never the policy.
  check(await gate(producer) === 'refused', 'host-only: a producer is refused with a reason');
  check(await gate(host) === 'yes', 'host-only: the host still runs the take');
  check(await gate(guest) === 'no', 'host-only: a guest is not even asked');
  check(await gate(producer, plain) === 'yes', 'a session without a webinar is unaffected');

  const refused = async (who: mongoose.Types.ObjectId, s = sid) => refuseLocalCopy(String(s), String(who)).then(() => null, (e: Error & { status?: number }) => e.status ?? -1);
  check(await refused(guest) === 403, 'no local copies: a guest segment is refused (403)');
  check(await refused(producer) === 403, 'no local copies: a producer segment is refused (403)');
  check(await refused(host) === null, 'the host\'s own segments always pass');
  check(await refused(guest, plain) === null, 'a session without a webinar takes guest segments');
  await Webinar.updateOne({ _id: w._id }, { $set: { 'recordingPolicy.guestLocal': true } });
  check(await refused(guest) === null, 'turned back on: guest segments pass again');

  const r = await Registrant.create({ webinarId: w._id, sessionId: sid, userId: host, email: 'viewer@example.test', name: 'Vi', consentAt: new Date(), consentText: 'x', nonce: 'n', tokenHash: 'h' });
  const open = async () => ({ w: (await Webinar.findById(w._id))!, session: (await Session.findById(sid))!, r });
  check((await watchView(await open())).watermark === 'viewer@example.test', 'watermark on: the viewer\'s own email');
  await Webinar.updateOne({ _id: w._id }, { $set: { 'recordingPolicy.watermark': false } });
  check((await watchView(await open())).watermark === null, 'watermark off: nothing drawn');
}

main()
  .catch((e: Error) => { failed++; process.stdout.write(`FAIL crashed: ${e.stack ?? e.message}\n`); })
  .finally(async () => {
    await closeCheckDb().catch(() => undefined);
    process.stdout.write(`recording-policy-db: ${passed} passed, ${failed} failed\n`);
    process.exit(failed ? 1 : 0);
  });
