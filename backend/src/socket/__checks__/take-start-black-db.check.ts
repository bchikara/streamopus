/**
 * A take starts with picture and sound, not seconds of black (rec-black-start, 2026-12-20), against a real Mongo
 * and the real start-recording handler and stitcher.
 *
 *   run:   npx tsx src/socket/__checks__/take-start-black-db.check.ts
 *   needs: CHECK_MONGO_URI (its own database, dropped at the end) and ffmpeg.
 *
 * The bug: a 23 s solo take whose first 11 s were black and silent. The server dated the take's start when the
 * start-recording request arrived, before its consent, stage and session writes; every recorder (the host's too)
 * starts only on the answer, and the stitcher fills each first segment's offset from that start with black and
 * silence. Under load the writes took seconds.
 *
 * Asserts: with every session write slowed by 1.5 s, the answer's recordingStartTime is within 150 ms of the
 * server's clock when it answers, the broadcast carries the same start, and the session saves it; a recorder
 * started on that answer (placed as frontend lib/recording/takeOrigin.ts and LocalRecorder do) gives a stitched
 * take whose picture and sound begin within 0.5 s (ffmpeg blackdetect / silencedetect), with the length it
 * recorded; a guest who started 3 s later still sits 3 s in (late joiners keep their place).
 */
import { execSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

process.env.MONGODB_URI = checkDbUri('take-start-black');

let failed = 0;
const t = (name: string, ok: boolean, extra: unknown = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra !== '' ? `  ${JSON.stringify(extra)}` : ''}\n`);
};
const sh = (cmd: string): string => execSync(cmd, { shell: '/bin/sh', stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const shErr = (cmd: string): string => execSync(`${cmd} 2>&1`, { shell: '/bin/sh' }).toString();
const SLOW_MS = 1500;

type Handler = (data: unknown, ack?: (r: unknown) => void) => Promise<void>;
function fakeSocket(userId: string, sessionId: string) {
  const handlers = new Map<string, Handler>();
  const emitted: Array<{ event: string; data: unknown }> = [];
  const socket = {
    id: 'check-socket',
    data: { userId, roles: new Map([[sessionId, { role: 'host', at: Date.now() }]]) },
    on: (event: string, fn: Handler) => { handlers.set(event, fn); },
    emit: (event: string, data: unknown) => { emitted.push({ event, data }); },
  };
  return { socket, handlers, emitted };
}

/** A WebM like MediaRecorder writes: a moving test picture and a tone, `secs` long. */
function segment(dir: string, name: string, secs: number): string {
  const out = path.join(dir, name);
  sh(`ffmpeg -hide_banner -loglevel error -y -f lavfi -i testsrc=size=320x180:rate=30:duration=${secs} -f lavfi -i sine=frequency=440:duration=${secs} -c:v libvpx -b:v 300k -deadline realtime -cpu-used 8 -c:a libopus -f webm "${out}"`);
  return out;
}

/** Seconds of black and of silence at the very start of `file` (0 when it starts with media). */
function leadingEmpty(file: string): { black: number; silence: number } {
  const black = /black_start:0(?:\.0+)?\s+black_end:([\d.]+)/.exec(shErr(`ffmpeg -hide_banner -nostats -i "${file}" -vf blackdetect=d=0.1:pix_th=0.1 -an -f null -`));
  const silent = shErr(`ffmpeg -hide_banner -nostats -i "${file}" -af silencedetect=n=-50dB:d=0.1 -vn -f null -`);
  const start = /silence_start: (-?[\d.e-]+)/.exec(silent);
  const end = /silence_end: ([\d.]+)/.exec(silent);
  return { black: black ? Number(black[1]) : 0, silence: start && Math.abs(Number(start[1])) < 0.05 && end ? Number(end[1]) : 0 };
}

async function startTakeSlowly(sessionId: string, hostId: string) {
  const { default: Session } = await import('../../models/Session');
  const { registerRecordingHandlers } = await import('../handlers/recordingHandlers');
  const broadcasts: Array<{ event: string; data: Record<string, unknown> }> = [];
  const room = { emit: (event: string, data: Record<string, unknown>) => { broadcasts.push({ event, data }); } };
  const io = { to: () => room, in: () => ({ fetchSockets: async () => [], emit: room.emit }) };
  const s = fakeSocket(hostId, sessionId);
  registerRecordingHandlers(io as never, s.socket as never);
  // Every session write before the answer is slow, as on a loaded server.
  const save = Session.prototype.save;
  Session.prototype.save = async function slowSave(this: unknown, ...args: unknown[]) {
    await new Promise((r) => setTimeout(r, SLOW_MS));
    return (save as (...a: unknown[]) => Promise<unknown>).apply(this, args);
  } as typeof save;
  const sent = Date.now();
  let answeredAt = 0;
  const ack = await new Promise<Record<string, unknown>>((resolve) => {
    void s.handlers.get('start-recording')?.({ sessionId, recommendedQuality: { videoQuality: '720p', audioQuality: 'high' } }, (r) => { answeredAt = Date.now(); resolve(r as Record<string, unknown>); });
  });
  Session.prototype.save = save;
  return { ack, sent, answeredAt, started: broadcasts.find((b) => b.event === 'recording-started')?.data };
}

async function main(): Promise<void> {
  await openCheckDb('take-start-black');
  const mongoose = (await import('mongoose')).default;
  const { stitchTakeSegments, removeStitchOutput } = await import('../../services/takeStitchService');
  const db = mongoose.connection.db;
  if (!db) throw new Error('no database');
  const host = new mongoose.Types.ObjectId();
  const show = new mongoose.Types.ObjectId();
  const sessionId = new mongoose.Types.ObjectId();
  await db.collection('users').insertOne({ _id: host, email: `black-start-${host}@test.local`, name: 'Host' });
  await db.collection('projects').insertOne({ _id: show, userId: host, name: 'Show' });
  await db.collection('sessions').insertOne({ _id: sessionId, userId: host, projectId: show, name: 'Take', shareToken: `black-${sessionId}`, recordingTakes: [],
    date: new Date(), startTime: '10:00', endTime: '11:00' });

  const { ack, sent, answeredAt, started } = await startTakeSlowly(String(sessionId), String(host));
  const start = Number(ack.recordingStartTime);
  const serverNow = Number(ack.serverNow);
  t('the take started', ack.ok === true && typeof ack.recordingId === 'string', ack);
  t(`the server's work before the answer was slow (>= ${SLOW_MS} ms)`, answeredAt - sent >= SLOW_MS, answeredAt - sent);
  t('the take is dated when the server answers, not when the request arrived', serverNow - start >= 0 && serverNow - start < 150, { sinceStart: serverNow - start, sinceRequest: start - sent });
  t('the room hears the same start', Number(started?.recordingStartTime) === start, started?.recordingStartTime);
  const saved = await db.collection('sessions').findOne({ _id: sessionId });
  t('the session keeps the same start (late joiners and markers read it)', (saved?.recordingStartTime as Date | undefined)?.getTime() === start);

  // The host's recorder, started on the answer: its first segment's offset from the take's origin on its clock.
  const deviceNow = answeredAt;
  const origin = Math.min(start - (serverNow - deviceNow), deviceNow);
  const hostOffsetMs = Math.max(0, deviceNow - origin);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'take-start-black-'));
  try {
    const hostSeg = segment(work, 'host.webm', 15);
    const host15 = await stitchTakeSegments([hostSeg], [hostOffsetMs]);
    const lead = leadingEmpty(host15.outputPath);
    t('the host\'s take starts with picture within 0.5 s', lead.black < 0.5, { ...lead, hostOffsetMs });
    t('and with sound within 0.5 s', lead.silence < 0.5, lead);
    t('and is as long as what was recorded', Math.abs(host15.durationSec - 15) < 0.6, host15.durationSec);
    removeStitchOutput(host15.outputPath);

    // The owner's take as it was: a start dated 11 s before the recorder ran.
    const old = await stitchTakeSegments([segment(work, 'old.webm', 12)], [11000]);
    const oldLead = leadingEmpty(old.outputPath);
    t('(the old dating reproduces the owner\'s 11 s black, silent start)', oldLead.black > 10.5 && oldLead.silence > 10.5, oldLead);
    removeStitchOutput(old.outputPath);

    // A guest who started 3 s into the take keeps their place: 3 s of filler, then their media.
    const guest = await stitchTakeSegments([segment(work, 'guest.webm', 12)], [hostOffsetMs + 3000]);
    const guestLead = leadingEmpty(guest.outputPath);
    t('a late guest still starts 3 s in', Math.abs(guestLead.black - 3 - hostOffsetMs / 1000) < 0.2 && Math.abs(guest.durationSec - 15 - hostOffsetMs / 1000) < 0.6, { ...guestLead, durationSec: guest.durationSec });
    removeStitchOutput(guest.outputPath);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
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
