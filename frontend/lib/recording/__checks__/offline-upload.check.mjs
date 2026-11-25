// Run: node lib/recording/__checks__/offline-upload.check.mjs (bundles the modules with esbuild)
//
// The network dropping mid-take (tracker rec-segment-upload). No browser:
//   1. the online/offline state machine (lib/upload/uploadLink.ts) and its backoff,
//   2. a two-hour take streamed through the real segment upload queue
//      (lib/upload/streamingSegment.ts) on a virtual clock, with an uploader that
//      fails for 10 minutes and then recovers: every byte arrives in order, the
//      parts are R2-shaped, and memory stays flat,
//   3. a reload mid-outage: the journal is replayed and the upload continues from
//      the first part the server lacks, under the same upload id,
//   4. storage pressure and the calm status lines.
import { execSync } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const out = path.join(root, 'node_modules', '.cue-check', 'offline-upload.mjs');
const entry = [
  "export * from './lib/upload/streamingSegment.ts';",
  "export * from './lib/upload/uploadLink.ts';",
  "export { backoffDelay, HttpFailure, PART_BACKOFF } from './lib/upload/retry.ts';",
  "export { planResume } from './lib/recording/takeJournal.ts';",
  "export * from './lib/recording/storageGuard.ts';",
  "export * from './lib/recording/uploadProgress.ts';",
].join('\n');
execSync(`npx --no-install esbuild --bundle --platform=node --format=esm --outfile="${out}" --log-level=error`, { cwd: root, input: entry });
const M = await import(out);
const { HttpFailure, UploadLink, StreamingSegmentUpload, SEGMENT_PART_BYTES, backoffDelay, PART_BACKOFF, planResume, storagePressure, summarizeUploads, selfUploadLine, personUploadLabel, parseReport, toReport, OFFLINE_RECORDING_LINE } = M;

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '—', JSON.stringify(got)); } };

/** A virtual clock: timers fire only when the check advances time. */
function virtualClock() {
  let now = 0;
  let timers = [];
  return {
    now: () => now,
    timer: {
      set: (fn, ms) => { const t = { at: now + ms, fn }; timers.push(t); return t; },
      clear: (t) => { timers = timers.filter((x) => x !== t); },
    },
    async advanceTo(t) {
      for (;;) {
        await settle();
        const due = timers.filter((x) => x.at <= t).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        now = Math.max(now, due.at);
        timers = timers.filter((x) => x !== due);
        due.fn();
      }
      now = t;
      await settle();
    },
  };
}
async function settle() { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); }

console.log('\n1. online state machine and backoff');
{
  const clock = virtualClock();
  const link = new UploadLink(true, clock.timer);
  const seen = [];
  link.onChange((s) => seen.push(s));
  ok('starts online', link.state() === 'online');
  link.reportFailure('network');
  ok('one request with no answer: retrying, not yet offline', link.state() === 'retrying');
  link.reportFailure('network');
  ok('two in a row: offline even though the browser says online', link.state() === 'offline');
  link.reportFailure('fatal');
  ok('a refusal does not count against the network', link.state() === 'offline');
  link.reportSuccess();
  ok('an answer brings it back online', link.state() === 'online');
  link.setBrowserOnline(false);
  ok('the browser going offline is offline at once', link.state() === 'offline');
  let woke = false;
  void link.sleep(30_000).then(() => { woke = true; });
  let online = false;
  void link.waitOnline().then(() => { online = true; });
  await settle();
  ok('waiting while offline', !woke && !online);
  link.setBrowserOnline(true);
  await settle();
  ok('coming back online wakes the backoff early and the online wait', woke && online);
  ok('listeners heard each change once', JSON.stringify(seen) === '["retrying","offline","online","offline","online"]', seen);
  const delays = [0, 1, 2, 3, 4, 5, 6, 10].map((a) => backoffDelay(a, PART_BACKOFF, () => 0.5));
  ok('backoff doubles from 1 s and caps at 30 s', JSON.stringify(delays) === '[1000,2000,4000,8000,16000,30000,30000,30000]', delays);
}

/** A fake server: one multipart upload per initiate; parts land in order; fails while `down()`. */
function fakeServer(clock, down) {
  const uploads = new Map();
  let ids = 0;
  const calls = { initiate: 0, put: 0, putFailed: 0, finalize: 0 };
  const guard = () => { if (down()) throw new TypeError('Failed to fetch'); };
  const transport = {
    async initiate() { guard(); calls.initiate++; const id = `up-${++ids}`; uploads.set(id, { parts: new Map(), finalized: null }); return id; },
    async putPart(id, n, blob) {
      calls.put++;
      if (down()) { calls.putFailed++; throw new TypeError('Failed to fetch'); }
      uploads.get(id).parts.set(n, new Uint8Array(await blob.arrayBuffer()));
    },
    async finalize(id, total) { guard(); calls.finalize++; uploads.get(id).finalized = total; },
  };
  return { transport, uploads, calls };
}

/** An IndexedDB stand-in: chunks by seq; `working` false = every write fails (private mode, disk full). */
function fakeStore(working = true) {
  const chunks = new Map();
  const progress = [];
  return {
    chunks, progress,
    store: {
      async put(ref, data) { if (!working) return false; chunks.set(ref.seq, { ref, data }); return true; },
      async read(from, to) { return [...chunks.values()].filter((c) => c.ref.seq >= from && c.ref.seq <= to).sort((a, b) => a.ref.seq - b.ref.seq).map((c) => ({ seq: c.ref.seq, data: c.data })); },
      async release(upto) { for (const k of [...chunks.keys()]) if (k <= upto) chunks.delete(k); },
      async saveProgress(p) { progress.push(p); },
    },
  };
}

/** Chunk `seq` of the take: its bytes are derived from seq, so the server's copy can be checked byte for byte. */
const CHUNK_BYTES = 256 * 1024;
function chunkOf(seq) { const b = new Uint8Array(CHUNK_BYTES); b.fill(seq % 251); b[0] = seq & 0xff; b[1] = (seq >> 8) & 0xff; return new Blob([b]); }
function expectedHash(chunks) { const h = crypto.createHash('sha256'); for (let s = 0; s < chunks; s++) { const b = new Uint8Array(CHUNK_BYTES); b.fill(s % 251); b[0] = s & 0xff; b[1] = (s >> 8) & 0xff; h.update(b); } return h.digest('hex'); }
function serverHash(upload) { const h = crypto.createHash('sha256'); for (let n = 1; n <= upload.finalized; n++) h.update(upload.parts.get(n)); return h.digest('hex'); }

const TAKE_MS = 2 * 60 * 60 * 1000;
const CHUNK_MS = 2000;
const CHUNKS = TAKE_MS / CHUNK_MS;
const OUTAGE = [40 * 60 * 1000, 50 * 60 * 1000];

async function twoHourTake({ storeWorks, browserSaysOffline }) {
  const clock = virtualClock();
  const inOutage = () => clock.now() >= OUTAGE[0] && clock.now() < OUTAGE[1];
  const link = new UploadLink(true, clock.timer);
  const server = fakeServer(clock, inOutage);
  const db = fakeStore(storeWorks);
  const upload = new StreamingSegmentUpload({ store: db.store, transport: server.transport, link, random: () => 0.5 });
  const peak = { memory: 0, journal: 0, outageMemory: 0 };
  const states = new Set();
  let caughtUpAt = null;
  for (let seq = 0; seq < CHUNKS; seq++) {
    const t = seq * CHUNK_MS;
    if (browserSaysOffline && t === OUTAGE[0]) link.setBrowserOnline(false);
    if (browserSaysOffline && t === OUTAGE[1]) link.setBrowserOnline(true);
    await clock.advanceTo(t);
    upload.push(chunkOf(seq));
    await settle();
    states.add(link.state());
    peak.memory = Math.max(peak.memory, upload.memoryBytes);
    peak.journal = Math.max(peak.journal, db.chunks.size * CHUNK_BYTES);
    if (inOutage()) peak.outageMemory = Math.max(peak.outageMemory, upload.memoryBytes);
    if (caughtUpAt === null && t > OUTAGE[1] && upload.recordedBytes - upload.uploadedBytes < 2 * SEGMENT_PART_BYTES) caughtUpAt = t;
  }
  upload.end();
  await clock.advanceTo(TAKE_MS + 60_000);
  const status = await Promise.race([upload.done, new Promise((r) => setTimeout(r, 100, 'pending'))]);
  return { upload, server, db, peak, states, status, caughtUpAt, link };
}

console.log('\n2. two-hour take, uploader down for 10 minutes (browser still says online)');
{
  const r = await twoHourTake({ storeWorks: true, browserSaysOffline: false });
  const up = r.server.uploads.get('up-1');
  ok('the segment completed', r.status === 'completed', r.status);
  ok('one upload for the whole segment (resumed, never restarted)', r.server.calls.initiate === 1 && r.server.uploads.size === 1, r.server.calls);
  ok('every byte arrived, in order (hash of 2 h of chunks)', up && serverHash(up) === expectedHash(CHUNKS));
  const sizes = [...up.parts.entries()].sort((a, b) => a[0] - b[0]).map(([, b]) => b.length);
  ok('every part but the last is exactly the part size (R2 rule)', sizes.slice(0, -1).every((s) => s === SEGMENT_PART_BYTES) && sizes.at(-1) <= SEGMENT_PART_BYTES && sizes.at(-1) > 0, sizes.slice(-3));
  ok('parts went up DURING the take, not at the end (most were sent before stop)', r.server.calls.put - r.server.calls.putFailed > sizes.length * 0.9);
  ok('failures were seen and retried', r.server.calls.putFailed > 0, r.server.calls);
  ok('the link went offline during the outage and back online', r.states.has('offline') && r.link.state() === 'online', [...r.states]);
  ok('nothing waits in memory when the journal works (peak 0 bytes)', r.peak.memory === 0, r.peak.memory);
  ok('the journal held the outage backlog, then emptied', r.peak.journal >= 250 * CHUNK_BYTES && r.db.chunks.size === 0, { peak: r.peak.journal, left: r.db.chunks.size });
  ok('caught up within 3 minutes of the network returning', r.caughtUpAt !== null && r.caughtUpAt - OUTAGE[1] <= 3 * 60 * 1000, r.caughtUpAt && (r.caughtUpAt - OUTAGE[1]) / 1000);
  ok('the progress record says every part is up', r.db.progress.at(-1)?.partsDone === sizes.length, r.db.progress.at(-1));
}

console.log('\n3. same take, browser reports offline, and no journal (private mode)');
{
  const r = await twoHourTake({ storeWorks: false, browserSaysOffline: true });
  const up = r.server.uploads.get('up-1');
  ok('completed with every byte', r.status === 'completed' && serverHash(up) === expectedHash(CHUNKS));
  ok('with no journal the backlog waits in memory during the outage', r.peak.outageMemory > 100 * CHUNK_BYTES, r.peak.outageMemory);
  ok('and is released as it uploads: memory ends empty', r.upload.memoryBytes === 0, r.upload.memoryBytes);
  ok('outside an outage memory stays under two parts', r.peak.memory <= 2 * SEGMENT_PART_BYTES + r.peak.outageMemory, r.peak.memory);
  ok('no request was wasted while the browser said offline (only the first failure)', r.server.calls.putFailed <= 2, r.server.calls);
}

console.log('\n4. reload mid-outage: journal replay continues the same upload');
{
  const clock = virtualClock();
  let down = false;
  const link = new UploadLink(true, clock.timer);
  const server = fakeServer(clock, () => down);
  const db = fakeStore(true);
  const first = new StreamingSegmentUpload({ store: db.store, transport: server.transport, link, random: () => 0.5 });
  const TOTAL = 300;
  for (let seq = 0; seq < TOTAL; seq++) {
    if (seq === 200) down = true;
    await clock.advanceTo(seq * CHUNK_MS);
    first.push(chunkOf(seq));
    await settle();
  }
  const before = db.progress.at(-1);
  first.abort(); // the tab crashed: the object is gone, only the journal and the server remain
  const refs = [...db.chunks.values()].map((c) => c.ref).sort((a, b) => a.seq - b.seq);
  ok('parts before the outage were uploaded and their chunks dropped', before.partsDone > 0 && refs[0].offset <= before.partsDone * SEGMENT_PART_BYTES && refs[0].offset + refs[0].size > before.partsDone * SEGMENT_PART_BYTES - CHUNK_BYTES, { before, first: refs[0] });
  ok('the pending chunks are all still in the journal', refs.at(-1).seq === TOTAL - 1 && refs.length < TOTAL);
  const plan = planResume([{ key: 'k', takeId: 't', participantId: 'u', projectId: 'p', sessionId: 's', stream: 'camera', index: 0, startOffsetMs: 0, mimeType: 'video/webm', startedAt: 0, lastChunkAt: 0, uploaded: false, uploadId: before.uploadId, partsDone: before.partsDone, partSize: before.partSize, bytes: before.bytes }]);
  ok('the reload plans this segment as pending', plan.camera?.pending.length === 1 && plan.camera.next === 1, plan);
  down = false;
  const putsBefore = server.calls.put;
  const seg = plan.camera.pending[0];
  const second = new StreamingSegmentUpload({
    store: db.store, transport: server.transport, link: new UploadLink(true, clock.timer), random: () => 0.5,
    resume: { uploadId: seg.uploadId, partsDone: seg.partsDone, partSize: seg.partSize, chunks: refs, bytes: TOTAL * CHUNK_BYTES },
  });
  second.end();
  await clock.advanceTo(TOTAL * CHUNK_MS + 120_000);
  const status = await Promise.race([second.done, new Promise((r) => setTimeout(r, 100, 'pending'))]);
  const up = server.uploads.get(before.uploadId);
  const totalParts = Math.ceil((TOTAL * CHUNK_BYTES) / SEGMENT_PART_BYTES);
  ok('the replay finished under the same upload id', status === 'completed' && server.calls.initiate === 1 && up.finalized === totalParts, { status, initiate: server.calls.initiate, finalized: up?.finalized });
  ok('only parts the server lacked were sent again', server.calls.put - putsBefore === totalParts - before.partsDone, { sent: server.calls.put - putsBefore, lacking: totalParts - before.partsDone });
  ok('no byte lost across the crash', serverHash(up) === expectedHash(TOTAL));
  ok('the journal is empty afterwards', db.chunks.size === 0, db.chunks.size);
}

console.log('\n5. refusals and a lost upload');
{
  const clock = virtualClock();
  const link = new UploadLink(true, clock.timer);
  const refused = { initiate: async () => 'u', putPart: async () => { throw Object.assign(new Error('Forbidden'), {}); }, finalize: async () => undefined };
  const a = new StreamingSegmentUpload({ store: fakeStore().store, transport: refused, link, partSize: CHUNK_BYTES });
  a.push(chunkOf(0)); a.end();
  await clock.advanceTo(10_000);
  ok('a refusal gives up at once (the take declares the segment lost)', (await a.done) === 'failed' && a.error === 'Forbidden', a.error);
  let initiated = 0;
  let firstPut = true;
  const gone = {
    initiate: async () => `u${++initiated}`,
    putPart: async () => { if (firstPut) { firstPut = false; throw new HttpFailure('Upload not found', 404); } },
    finalize: async () => undefined,
  };
  const b = new StreamingSegmentUpload({ store: fakeStore().store, transport: gone, link, partSize: CHUNK_BYTES });
  b.push(chunkOf(0)); b.end();
  await clock.advanceTo(20_000);
  ok('the server lost an empty upload: started again, not failed', (await b.done) === 'completed' && initiated === 2, { initiated });
}

console.log('\n6. storage pressure and the calm lines');
{
  const GB = 1024 ** 3;
  ok('plenty of room: ok', storagePressure({ usage: 1 * GB, quota: 50 * GB }) === 'ok');
  ok('under 1 GB free: low', storagePressure({ usage: 9.3 * GB, quota: 10 * GB }) === 'low');
  ok('under 200 MB free: full (journaling stops, chunks wait in memory)', storagePressure({ usage: 50 * GB - 100 * 1024 ** 2, quota: 50 * GB }) === 'full');
  ok('no estimate: never blocks', storagePressure(undefined) === 'ok' && storagePressure({ usage: 5 }) === 'ok');
  const rec = summarizeUploads([{ status: 'recording', uploadedBytes: 0, totalBytes: 10, speed: 0, offline: true }]);
  ok('offline mid-take: the calm line, not an alert', selfUploadLine(rec)?.text === OFFLINE_RECORDING_LINE && selfUploadLine(rec)?.tone === 'progress', selfUploadLine(rec));
  ok('recording normally: no line', selfUploadLine(summarizeUploads([{ status: 'recording', uploadedBytes: 0, totalBytes: 10, speed: 0 }])) === null);
  const low = summarizeUploads([{ status: 'recording', uploadedBytes: 0, totalBytes: 10, speed: 0, storageLow: true }]);
  ok('storage low mid-take: its own calm line', /almost out of space/.test(selfUploadLine(low)?.text ?? '') && selfUploadLine(low)?.tone === 'progress');
  const after = summarizeUploads([{ status: 'uploading', uploadedBytes: 5, totalBytes: 10, speed: 0, offline: true }]);
  ok('offline after the take: will upload when back, keep the tab open', /will upload when you’re back · keep this tab open/.test(selfUploadLine(after)?.text ?? ''));
  const report = parseReport(toReport(rec));
  ok('the host is told the guest is offline', report?.offline === true && personUploadLabel(report)?.text === 'Offline · will upload later', report);
  ok('a normal report carries no offline flag', parseReport(toReport(summarizeUploads([{ status: 'uploading', uploadedBytes: 1, totalBytes: 2, speed: 1 }])))?.offline === undefined);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
