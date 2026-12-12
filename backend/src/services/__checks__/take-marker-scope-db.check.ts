/**
 * A take id seen in the studio never reaches another account's markers (security review 2026-12-12;
 * services/markerScope.ts, socket/handlers/markerHandlers.ts, the start-recording guard), against a real Mongo.
 *
 *   run:   npx tsx src/services/__checks__/take-marker-scope-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI or :27017; its own database, dropped at the end).
 *
 * The attack: a guest learns the host's take id from the recording-started broadcast and runs a take under that id
 * in a session of their own show. Asserts: no browser can name a take id any more (start-recording takes none; the
 * server makes it, services/takeSelection.ts newTakeId); even with such a take running (made before this fix), the attacker
 * cannot fill the host's 500-mark cap (the host still marks, counted in its own session only), and neither the
 * attacker's Recording under that id nor any reader (GET markers, take marks) shows the host's marks; the host's
 * readers show only the host's marks; a take with no session reads only its own people's marks.
 */
import dotenv from 'dotenv';
dotenv.config();
import type { Request, Response } from 'express';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

process.env.MONGODB_URI = checkDbUri('take-marker-scope');

let failed = 0;
const t = (name: string, ok: boolean, extra: unknown = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${JSON.stringify(extra)}` : ''}\n`);
};

type Handler = (data: unknown) => Promise<void>;
/** A socket of someone running a session: the role cache is filled, so no studio room or join is needed. */
function fakeSocket(userId: string, sessionId: string) {
  const handlers = new Map<string, Handler>();
  const emitted: Array<{ event: string; data: unknown }> = [];
  const socket = {
    data: { userId, roles: new Map([[sessionId, { role: 'host', at: Date.now() }]]) },
    on: (event: string, fn: Handler) => { handlers.set(event, fn); },
    emit: (event: string, data: unknown) => { emitted.push({ event, data }); },
  };
  return { socket, handlers, emitted };
}

async function getMarkers(userId: unknown, recordingId: unknown): Promise<Array<{ label?: string }>> {
  const { getRecordingMarkers } = await import('../../controllers/recordingTranscriptController');
  let body: { markers?: Array<{ label?: string }> } = {};
  const res = { status() { return this; }, json(b: typeof body) { body = b; return this; } } as unknown as Response;
  await getRecordingMarkers({ user: { userId: String(userId) }, params: { id: String(recordingId) }, method: 'GET' } as unknown as Request, res);
  return body.markers ?? [];
}

async function main(): Promise<void> {
  await openCheckDb('take-marker-scope');
  const mongoose = (await import('mongoose')).default;
  const { Project, Recording } = await import('../../models/Project');
  const Session = (await import('../../models/Session')).default;
  const Marker = (await import('../../models/Marker')).default;
  const { takeMarkSeconds } = await import('../markerScope');
  const { newTakeId } = await import('../takeSelection');
  const { EVENT_RULES } = await import('../../socket/eventRules');
  const { checkPayload } = await import('../../utils/socketPayload');
  const { registerMarkerHandlers } = await import('../../socket/handlers/markerHandlers');
  const id = () => new mongoose.Types.ObjectId();

  const host = id();
  const attacker = id();
  const take = `rec-${Date.now()}-host`;
  const hostShow = await Project.create({ userId: host, name: 'Host show' });
  const attackerShow = await Project.create({ userId: attacker, name: 'Attacker show' });
  const slot = { date: new Date(), startTime: '10:00', endTime: '11:00', timezone: 'UTC' };
  const running = { recordingActive: true, recordingStartTime: new Date(Date.now() - 20_000), activeRecordingId: take };
  const hostSession = await Session.create({ userId: host, projectId: hostShow._id, name: 'Host session', ...slot, ...running });
  const attackerSession = await Session.create({ userId: attacker, projectId: attackerShow._id, name: 'Attacker session', ...slot });
  await Marker.create([1000, 2000].map((atMs) => ({ sessionId: hostSession._id, takeId: take, atMs, userId: host, label: 'host secret' })));

  const ids = new Set(Array.from({ length: 100 }, () => newTakeId()));
  t('take ids are the server\'s and never repeat', ids.size === 100 && [...ids].every((x) => /^take-[0-9a-z]+-[0-9a-f]{18}$/.test(x)));
  t('start-recording carries no take id rule (the server makes one)', !JSON.stringify(EVENT_RULES['start-recording']).includes('recordingId')
    && checkPayload(EVENT_RULES['start-recording'], [{ sessionId: String(attackerSession._id) }]).ok);

  // As if the attacker's take had started under that id before this fix: they mark as much as they like in their own session.
  await Session.updateOne({ _id: attackerSession._id }, { $set: running });
  await Marker.insertMany(Array.from({ length: 500 }, (_, i) => ({ sessionId: attackerSession._id, takeId: take, atMs: i, userId: attacker, label: 'injected' })));
  const io = { to: () => ({ emit: () => undefined }) };
  const add = async (userId: unknown, sessionId: unknown) => {
    const s = fakeSocket(String(userId), String(sessionId));
    registerMarkerHandlers(io as never, s.socket as never);
    await s.handlers.get('marker:add')?.({ sessionId: String(sessionId), label: 'mark' });
    return s.emitted;
  };
  const attackerTry = await add(attacker, attackerSession._id);
  t('the attacker\'s own session is at its cap', attackerTry.some((e) => e.event === 'marker-refused'), attackerTry);
  const hostTry = await add(host, hostSession._id);
  t('the host still marks: the cap counts the host\'s session only', !hostTry.some((e) => e.event === 'marker-refused')
    && (await Marker.countDocuments({ takeId: take, sessionId: hostSession._id })) === 3, hostTry);

  const hostRec = await Recording.create({ projectId: hostShow._id, sessionId: hostSession._id, tempRecordingId: take, name: 'Host take', duration: 0, trackIds: [], tracks: [], participants: [] });
  const attackerRec = await Recording.create({ projectId: attackerShow._id, sessionId: attackerSession._id, tempRecordingId: take, name: 'Forged', duration: 0, trackIds: [], tracks: [], participants: [] });
  const seen = await getMarkers(attacker, attackerRec._id);
  t('GET markers of the attacker\'s take never shows the host\'s marks', seen.length === 500 && !seen.some((m) => m.label === 'host secret'), seen.length);
  const mine = await getMarkers(host, hostRec._id);
  t('GET markers of the host\'s take shows only the host\'s marks', mine.length === 3 && !mine.some((m) => m.label === 'injected'), mine.map((m) => m.label));
  t('the take marks every reader uses (chapters, retakes, clip hints, quotes) are the host\'s only', JSON.stringify(await takeMarkSeconds(hostRec._id)).startsWith('[1,2,') && (await takeMarkSeconds(hostRec._id)).length === 3);
  t('and the attacker\'s take never gets the host\'s', !(await takeMarkSeconds(attackerRec._id)).some((s) => s === 1 || s === 2));

  const loose = `rec-${Date.now()}-solo`;
  await Marker.create({ sessionId: hostSession._id, takeId: loose, atMs: 5000, userId: host, label: 'host secret' });
  const looseRec = await Recording.create({ projectId: attackerShow._id, tempRecordingId: loose, name: 'Solo', duration: 0, trackIds: [], tracks: [], participants: [], takeParts: { [String(attacker)]: { status: 'ready' } } });
  t('a take with no session reads only its own people\'s marks', (await takeMarkSeconds(looseRec._id)).length === 0 && (await getMarkers(attacker, looseRec._id)).length === 0);
}

main()
  .catch((error: Error) => { failed++; process.stdout.write(`FAIL ${error.message}\n`); })
  .finally(async () => {
    await closeCheckDb();
    process.stdout.write(failed ? `${failed} failed\n` : 'take-marker-scope: all passed\n');
    process.exit(failed ? 1 : 0);
  });
