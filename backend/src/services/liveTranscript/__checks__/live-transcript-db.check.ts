/**
 * The studio live transcript against a real Mongo (services/liveTranscript/,
 * controllers/liveTranscriptController.ts), with a stub speech service on a
 * free port standing in for Whisper. Covers the security review of 2026-12-11:
 *
 * - two sessions recording takes with the SAME take id (ids are made by the
 *   host's browser): each one's words land only in its own session, a take end
 *   in one never flushes the other's waiting words, the crew of one never reads
 *   the other's lines, and purging one take leaves the other session's lines,
 *   marks and chat alone
 * - only the host or someone on stage is transcribed: a guest backstage, a
 *   guest only asking to come on, and a removed person get 403 before any
 *   audio is heard; someone taken off stage while their audio is being heard
 *   gets nothing saved
 * - a guest reads only {on}; highlighting a line of another session is refused
 * - account deletion removes what a person said in other hosts' sessions and
 *   the highlights made of it; their export holds their own lines
 *
 *   run:   npx tsx src/services/liveTranscript/__checks__/live-transcript-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI's server). Uses its own database and
 *          its own throwaway redis-server; both are gone at the end.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import mongoose from 'mongoose';
import type { Request, Response } from 'express';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => { const port = (srv.address() as net.AddressInfo).port; srv.close(() => resolve(port)); });
  });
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

/** Every window is heard as this sentence; the last word sits near the window's end, so it waits for the next window. */
let heardCalls = 0;
let hold: Promise<void> | null = null;
async function stubSpeech(): Promise<http.Server> {
  const port = await freePort();
  process.env.TRANSCRIBE_PROVIDER = 'local';
  process.env.TRANSCRIPTION_API_URL = `http://127.0.0.1:${port}`;
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      heardCalls++;
      void (hold ?? Promise.resolve()).then(() => {
        const words = [{ start: 0.5, end: 0.9, text: 'Plans' }, { start: 1.0, end: 1.4, text: 'change' }, { start: 7.2, end: 7.6, text: 'Friday' }];
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ success: true, transcript: { language: 'en', duration: 8, words } }));
      });
    });
  });
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', () => r()));
  return server;
}

process.env.MONGODB_URI = checkDbUri('live-transcript');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';

interface Reply { status: number; body: Record<string, unknown> }
function fakeRes(): { res: Response; out: Reply } {
  const out: Reply = { status: 200, body: {} };
  const res = { status(code: number) { out.status = code; return this; }, json(b: Record<string, unknown>) { out.body = b; return this; } };
  return { res: res as unknown as Response, out };
}
const req = (userId: string, params: Record<string, string>, extra: Partial<Request> = {}): Request =>
  ({ user: { userId }, params, query: {}, headers: {}, body: undefined, ...extra }) as unknown as Request;

const TAKE = 'same-take-id-from-a-browser';

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  const speech = await stubSpeech();
  await openCheckDb('live-transcript');
  try {
    const { default: Session } = await import('../../../models/Session');
    const { default: Marker } = await import('../../../models/Marker');
    const { Recording } = await import('../../../models/Project');
    const { StreamChatMessage } = await import('../../../models/StreamChatMessage');
    const { LiveTranscriptLine } = await import('../../../models/LiveTranscriptLine');
    const live = await import('../live');
    const ctl = await import('../../../controllers/liveTranscriptController');
    const { highlightLine } = await import('../highlight');
    const { purgeRecordingData } = await import('../../recordingPurge');
    const { deleteSpokenLines } = await import('../../accountDeletion');
    const { SECTIONS } = await import('../../accountExportSections');

    const id = () => new mongoose.Types.ObjectId();
    const hostA = id(); const hostB = id(); const guest = id(); const backstage = id(); const asking = id(); const removed = id();
    const start = new Date(Date.now() - 60_000);
    const mk = (host: mongoose.Types.ObjectId, extra: Record<string, unknown> = {}) => Session.create({
      name: 'Show', userId: host, date: new Date(), startTime: '10:00', endTime: '11:00', status: 'active',
      liveTranscript: true, recordingActive: true, recordingStartTime: start, activeRecordingId: TAKE,
      crew: [{ userId: guest, name: 'Gia', role: 'guest' }, { userId: backstage, name: 'Bo', role: 'guest' }, { userId: asking, name: 'Ash', role: 'guest' }, { userId: removed, name: 'Rem', role: 'guest' }],
      stage: [guest, asking], stageAsk: [asking], removed: [removed], ...extra,
    });
    const a = await mk(hostA);
    const b = await mk(hostB);
    const audio = Buffer.alloc(400, 1);
    const chunkReq = (sessionId: string, userId: string) => {
      const now = Date.now();
      return req(String(userId), { id: sessionId }, { body: audio, query: { start: String(now - 8000), dur: '8000', sent: String(now) }, headers: { 'content-type': 'audio/webm' } } as Partial<Request>);
    };
    const send = async (sessionId: string, userId: mongoose.Types.ObjectId) => { const r = fakeRes(); await ctl.postLiveChunk(chunkReq(sessionId, String(userId)), r.res); return r.out; };

    // Stage rule: refused before anything is heard.
    const before = heardCalls;
    check((await send(String(a._id), backstage)).status === 403, 'a guest backstage is refused');
    check((await send(String(a._id), asking)).status === 403, 'a guest only asking to come on is refused');
    const rem = (await send(String(a._id), removed)).status;
    check(rem === 404 || rem === 403, 'a removed person is refused', rem);
    check(heardCalls === before, 'no audio of a refused person reaches the speech service', { heardCalls, before });

    // Same take id in two sessions.
    check((await send(String(a._id), hostA)).status === 202, 'the host of A is transcribed');
    check((await send(String(b._id), hostB)).status === 202, 'the host of B is transcribed');
    check((await send(String(a._id), guest)).status === 202, 'a guest on stage in A is transcribed');
    const linesOf = (s: unknown) => LiveTranscriptLine.find({ sessionId: s }).lean<Array<{ speakerId: string; takeId: string }>>();
    const aLines = await linesOf(a._id);
    const bLines = await linesOf(b._id);
    check(aLines.length === 2 && aLines.every((l) => [String(hostA), String(guest)].includes(l.speakerId)), 'A holds only its own speakers', aLines);
    check(bLines.length === 1 && bLines[0].speakerId === String(hostB), 'B holds only its host', bLines);

    // A's take ends: only A's waiting words ("Friday") are flushed, into A.
    await live.endLiveTake(String(a._id), TAKE);
    const aAfter = await LiveTranscriptLine.find({ sessionId: a._id, text: /Friday/ }).countDocuments();
    const bAfter = await LiveTranscriptLine.find({ sessionId: b._id, text: /Friday/ }).countDocuments();
    check(aAfter === 2, 'ending A flushes A\'s waiting words', aAfter);
    check(bAfter === 0, 'ending A never flushes B\'s waiting words into anything', bAfter);
    await live.endLiveTake(String(b._id), TAKE);
    check((await LiveTranscriptLine.find({ sessionId: b._id, text: /Friday/ }).countDocuments()) === 1, 'B\'s own end flushes B');

    // Reads: the crew of B sees only B; a guest gets only {on}.
    const rb = fakeRes();
    await ctl.getLiveTranscript(req(String(hostB), { id: String(b._id) }), rb.res);
    const bRead = (rb.out.body.lines as Array<{ userId: string }>) ?? [];
    check(bRead.length > 0 && bRead.every((l) => l.userId === String(hostB)), 'B\'s crew reads only B\'s lines', bRead);
    const rg = fakeRes();
    await ctl.getLiveTranscript(req(String(guest), { id: String(a._id) }), rg.res);
    check(JSON.stringify(Object.keys(rg.out.body).sort()) === JSON.stringify(['on', 'success']), 'a guest reads only on/off', rg.out.body);

    // Highlights stay in their session.
    const bLine = await LiveTranscriptLine.findOne({ sessionId: b._id }).lean<{ lineId: string }>();
    check((await highlightLine(String(a._id), String(bLine?.lineId), String(hostA))).ok === false, 'A cannot highlight a line of B');
    const aLine = await LiveTranscriptLine.findOne({ sessionId: a._id, speakerId: String(guest) }).lean<{ lineId: string }>();
    check((await highlightLine(String(a._id), String(aLine?.lineId), String(hostA))).ok === true, 'A highlights its own line');
    check((await highlightLine(String(b._id), String(bLine?.lineId), String(hostB))).ok === true, 'B highlights its own line');

    // Purging A's take (same take id as B's) leaves B's lines, marks and chat.
    const recA = await Recording.create({ name: 'Take A', projectId: id(), userId: hostA, sessionId: a._id, tempRecordingId: TAKE, status: 'ready', duration: 60 });
    await StreamChatMessage.create([{ sessionId: a._id, userId: hostA, takeId: TAKE, takeMs: 1, mid: 'a1', platform: 'youtube', author: 'V', text: 'a', at: new Date() },
      { sessionId: b._id, userId: hostB, takeId: TAKE, takeMs: 1, mid: 'b1', platform: 'youtube', author: 'V', text: 'b', at: new Date() }]);
    await purgeRecordingData(recA);
    check((await LiveTranscriptLine.countDocuments({ sessionId: a._id })) === 0, 'A\'s lines go with A\'s take');
    check((await LiveTranscriptLine.countDocuments({ sessionId: b._id })) === 2, 'B\'s lines with the same take id stay');
    check((await Marker.countDocuments({ sessionId: b._id })) === 1 && (await Marker.countDocuments({ sessionId: a._id })) === 0, 'only A\'s marks go');
    check((await StreamChatMessage.countDocuments({ sessionId: b._id })) === 1 && (await StreamChatMessage.countDocuments({ sessionId: a._id })) === 0, 'only A\'s chat goes');

    // Taken off stage while being heard: nothing kept.
    await Session.updateOne({ _id: b._id }, { $set: { stage: [guest] } });
    let release: () => void = () => undefined;
    hold = new Promise<void>((resolve) => { release = resolve; });
    const heard = send(String(b._id), guest);
    await pause(200);
    await Session.updateOne({ _id: b._id }, { $set: { stage: [] } });
    release();
    const offStage = await heard;
    hold = null;
    check(offStage.status === 403, 'taken off stage while heard: refused', offStage);
    check((await LiveTranscriptLine.countDocuments({ sessionId: b._id, speakerId: String(guest) })) === 0, 'no line of a person taken off stage');

    // The guest's account goes: their words in B (another host's session) and the highlight of them go too.
    await Session.updateOne({ _id: b._id }, { $set: { stage: [guest] } });
    await send(String(b._id), guest);
    await live.endLiveTake(String(b._id), TAKE);
    const gLine = await LiveTranscriptLine.findOne({ sessionId: b._id, speakerId: String(guest) }).lean<{ lineId: string }>();
    check(Boolean(gLine), 'the guest has a line in B');
    await highlightLine(String(b._id), String(gLine?.lineId), String(hostB));
    const section = SECTIONS.find((x) => x.name === 'liveTranscript');
    const exported: unknown[] = [];
    const rows = section ? await section.rows({ uid: guest, projectIds: [], recordingIds: [], transcriptIds: [], sessionIds: [] }) : [];
    for await (const row of rows as AsyncIterable<unknown>) exported.push(row);
    check(exported.length > 0 && exported.every((row) => (row as { speakerId?: string }).speakerId === String(guest)), 'the guest\'s export holds only their own lines in B', exported.length);
    await deleteSpokenLines(String(guest));
    check((await LiveTranscriptLine.countDocuments({ speakerId: String(guest) })) === 0, 'deleting the guest removes their lines in other hosts\' sessions');
    check((await Marker.countDocuments({ sessionId: b._id, lineId: gLine?.lineId })) === 0, 'and the highlight made of their words');
    check((await LiveTranscriptLine.countDocuments({ sessionId: b._id, speakerId: String(hostB) })) > 0, 'the host\'s own lines stay');
  } finally {
    await closeCheckDb();
    speech.close();
    redis.kill();
  }
  process.stdout.write(`live-transcript-db: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((e: unknown) => { process.stdout.write(`FAIL threw: ${(e as Error).stack}\n`); process.exit(1); });
