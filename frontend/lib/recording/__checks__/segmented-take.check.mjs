// Standalone check for segmented takes (docs/STUDIO_FUNCTIONAL_GAPS.md S-1, slices 2-3).
//
//   run:  node lib/recording/__checks__/segmented-take.check.mjs
//
// Runs the REAL RecordingOrchestrator + LocalRecorder (bundled with esbuild)
// against fake browser primitives: MediaStream tracks that can die, a
// MediaRecorder that flushes asynchronously like the real one (stop() flips
// state at once, dataavailable + stop events arrive later), the multipart
// upload routes each segment streams to, and the take-complete endpoint.
//
// The property under test: losing the recorded stream mid-take must NOT end
// the take. The footage before the loss is kept as a segment, recording
// resumes on the replacement, and the server is told exactly how many
// segments each stream produced — so it can refuse to stitch across a gap.

import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(here, '../../..');

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${JSON.stringify(detail)}` : ''}`); }
};
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

// ── fake browser ────────────────────────────────────────────────────────────
let nextTrackId = 1;
class FakeTrack {
  constructor(kind) { this.kind = kind; this.id = `t${nextTrackId++}`; this.readyState = 'live'; this.enabled = true; this.listeners = new Set(); }
  addEventListener(type, fn) { if (type === 'ended') this.listeners.add(fn); }
  removeEventListener(type, fn) { if (type === 'ended') this.listeners.delete(fn); }
  end() { this.readyState = 'ended'; [...this.listeners].forEach((fn) => fn()); }
}
class FakeMediaStream {
  constructor(tracks = []) { this.tracks = tracks; }
  getTracks() { return [...this.tracks]; }
  getVideoTracks() { return this.tracks.filter((t) => t.kind === 'video'); }
  getAudioTracks() { return this.tracks.filter((t) => t.kind === 'audio'); }
}
const recorders = [];
let emptyNextSegment = false;
class FakeMediaRecorder {
  static isTypeSupported(t) { return t.includes('webm'); }
  constructor(stream, options) { this.stream = stream; this.mimeType = options.mimeType; this.state = 'inactive'; recorders.push(this); }
  start() { this.state = 'recording'; this.empty = emptyNextSegment; emptyNextSegment = false; }
  pause() { this.state = 'paused'; }
  resume() { this.state = 'recording'; }
  stop() {
    if (this.state === 'inactive') return;
    this.state = 'inactive';
    setTimeout(() => {
      const data = this.empty ? new Blob([]) : new Blob([`media-${recorders.indexOf(this)}`], { type: this.mimeType });
      this.ondataavailable?.({ data });
      this.onstop?.();
    }, 5);
  }
}
const uploads = [];
let failUploadIndex = null;
/** How many part uploads of the failing segment fail (Infinity = refused for good, 403; finite = server hiccup, 503). */
let failTimes = Infinity;
let failStream = null;
const failCounts = new Map();
let partFailures = 0;
const takeCalls = [];
const statusCalls = [];
let takeResponses = [];
/** What the server reports for a take after the 202 (polled). */
let assembly = 'ready';
const multipart = new Map();
const reply = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: (k) => headers[k] ?? null }, json: async () => body });
// The segment's streaming upload (lib/upload/segmentTransport.ts): initiate, part address, PUT, receipt, finalize.
function multipartRoute(url, init) {
  const m = /\/api\/uploads\/multipart(?:\/([^/]+)\/([a-z-]+))?$/.exec(url);
  if (!m) return null;
  const body = init.body ? JSON.parse(init.body) : {};
  if (!m[1]) {
    const id = `up-${multipart.size + 1}`;
    multipart.set(id, body);
    uploads.push(body);
    return reply(200, { success: true, uploadId: id });
  }
  if (m[2] === 'part-url') return reply(200, { url: `https://r2.test/${m[1]}/${body.partNumber}` });
  return reply(200, { success: true });
}
function putRoute(url) {
  const id = /^https:\/\/r2\.test\/([^/]+)\//.exec(url)?.[1];
  const m = multipart.get(id);
  const key = `${m.recordingClientId}:${m.streamType}:${m.segmentIndex}`;
  const target = failUploadIndex !== null && m.segmentIndex === failUploadIndex && (!failStream || m.streamType === failStream);
  const n = (failCounts.get(key) ?? 0) + 1;
  if (target) failCounts.set(key, n);
  if (target && n <= failTimes) { partFailures++; return reply(failTimes === Infinity ? 403 : 503, {}); }
  return reply(200, {}, { ETag: '"etag"' });
}
globalThis.fetch = async (url, init = {}) => {
  await tick(2);
  if (netDown) throw new TypeError('Failed to fetch');
  if (init.method === 'PUT') return putRoute(url);
  const mp = multipartRoute(url, init);
  if (mp) return mp;
  if (!init.method || init.method === 'GET') {
    statusCalls.push(url);
    return reply(200, { success: true, status: assembly, error: assembly === 'error' ? 'stitch failed' : undefined });
  }
  takeCalls.push({ url, body: JSON.parse(init.body) });
  const status = takeResponses.length ? takeResponses.shift() : 202;
  return reply(status, { message: status === 409 ? 'Some segments have not finished uploading' : 'ok' });
};
globalThis.localStorage = { getItem: () => null };
globalThis.MediaStream = FakeMediaStream;
globalThis.MediaRecorder = FakeMediaRecorder;
const windowListeners = new Map();
globalThis.window = {
  location: { hostname: 'localhost', protocol: 'http:' }, setInterval, clearInterval,
  addEventListener: (type, fn) => windowListeners.set(type, [...(windowListeners.get(type) ?? []), fn]),
};
const fire = (type) => (windowListeners.get(type) ?? []).forEach((fn) => fn());
/** No network at all: every request rejects like fetch does offline. */
let netDown = false;

// ── bundle the real modules ─────────────────────────────────────────────────
const bundle = path.join(frontendRoot, 'node_modules', '.cue-check', 'orchestrator.mjs');
fs.mkdirSync(path.dirname(bundle), { recursive: true });
execSync(
  `npx --no-install esbuild lib/recording/RecordingOrchestrator.ts --bundle --platform=node --format=esm ` +
  `--outfile="${bundle}" --log-level=error`,
  { cwd: frontendRoot },
);
const { recordingOrchestrator: orch } = await import(bundle);
const { sameLiveTracks } = await import(bundle).then(() => import(
  (() => {
    const lr = path.join(frontendRoot, 'node_modules', '.cue-check', 'localRecorder.mjs');
    execSync(`npx --no-install esbuild lib/recording/LocalRecorder.ts --bundle --platform=node --format=esm --outfile="${lr}" --log-level=error`, { cwd: frontendRoot });
    return lr;
  })()
));

const camStream = () => new FakeMediaStream([new FakeTrack('video'), new FakeTrack('audio')]);
const base = (recordingId, streams) => ({
  recordingId, sessionId: 's1', projectId: 'p1', participantId: 'u1', streams, title: 'Check take',
  qualitySettings: { videoQuality: '720p', audioQuality: 'high' },
});
const reset = () => {
  uploads.length = 0; takeCalls.length = 0; statusCalls.length = 0; takeResponses = [];
  failUploadIndex = null; failTimes = Infinity; failStream = null; failCounts.clear(); assembly = 'ready'; partFailures = 0;
};
async function finish() {
  await orch.stop();
  return orch.waitForUploads();
}

console.log('\n1. clean take: one segment, one take-complete');
{
  reset();
  let lastStats = null;
  let completeEvents = 0;
  const offStats = orch.onStatsChange((s) => { lastStats = s; });
  const offDone = orch.onComplete(() => { completeEvents++; });
  await orch.start(base('rec-1', { camera: camStream() }));
  await tick(20);
  const failed = await finish();
  offStats(); offDone();
  ok('no failures', failed === 0, failed);
  // Carried over from the retired settle-path check (D-14): the LAST stats
  // event must hold the settled totals, not a zeroed map, or the UI can never
  // tell "saved" from "nothing happened".
  ok('final stats event carries the settled totals', lastStats?.completed === 1 && lastStats?.totalSize > 0 && lastStats?.uploading === 0, lastStats);
  ok('complete listeners fire exactly once', completeEvents === 1, completeEvents);
  ok('one segment uploaded as index 0 at offset 0', uploads.length === 1 && uploads[0].segmentIndex === 0 && uploads[0].segmentStartMs === 0, uploads);
  ok('take-complete declares camera:1', takeCalls.length === 1 && JSON.stringify(takeCalls[0].body.streams) === '{"camera":1}', takeCalls);
  ok('take-complete targets this take', takeCalls[0]?.url.endsWith('/api/recordings/takes/rec-1/complete'), takeCalls[0]?.url);
  ok('title forwarded', takeCalls[0]?.body.name === 'Check take');
  ok('orchestrator idle afterwards', !orch.isRecording());
}

console.log('\n2. stream dies mid-take and comes back: two segments, nothing truncated');
{
  reset();
  const a = camStream();
  let settled = null;
  const off = orch.onStatsChange((s) => { if (s.uploading === 0 && (s.completed || s.failed)) settled = s; });
  await orch.start(base('rec-2', { camera: a }));
  await tick(30);
  a.getVideoTracks()[0].end();
  await tick(20);
  ok('segment 0 uploaded right after the loss, before stop', uploads.length === 1 && uploads[0].segmentIndex === 0, uploads);
  ok('still recording while waiting for media', orch.isRecording());
  orch.updateStreams({ camera: camStream() });
  await tick(30);
  const failed = await finish();
  off();
  ok('two contiguous segments', uploads.map((u) => u.segmentIndex).join(',') === '0,1', uploads);
  ok('second segment starts later in the take', uploads[1].segmentStartMs > uploads[0].segmentStartMs, uploads);
  ok('take-complete declares camera:2', JSON.stringify(takeCalls[0]?.body.streams) === '{"camera":2}', takeCalls);
  ok('not reported as truncated, not failed', failed === 0 && settled && !settled.truncated, settled);
}

console.log('\n3. LiveKit re-wrapping the SAME tracks does not split the take');
{
  reset();
  const a = camStream();
  await orch.start(base('rec-3', { camera: a }));
  orch.updateStreams({ camera: new FakeMediaStream(a.getTracks()) });
  await tick(20);
  await finish();
  ok('still one segment', uploads.length === 1, uploads);
  ok('sameLiveTracks ignores the wrapper', sameLiveTracks(a, new FakeMediaStream(a.getTracks())));
}

console.log('\n4. stream lost and never back: footage kept, take marked truncated');
{
  reset();
  const a = camStream();
  let last = null;
  const off = orch.onStatsChange((s) => { last = s; });
  await orch.start(base('rec-4', { camera: a }));
  await tick(20);
  a.getTracks().forEach((t) => t.end());
  await tick(20);
  const failed = await finish();
  off();
  ok('the footage before the loss was uploaded', uploads.length === 1);
  ok('take still completed with camera:1', failed === 0 && JSON.stringify(takeCalls[0]?.body.streams) === '{"camera":1}', takeCalls);
  ok('stats say truncated so the UI shows "cut short"', last?.truncated === 1, last);
}

console.log('\n5. camera turned off: take continues on the mic immediately');
{
  reset();
  const cam = camStream();
  const mic = new FakeMediaStream([new FakeTrack('audio')]);
  await orch.start(base('rec-5', { camera: cam }));
  orch.updateStreams({ camera: cam, audio: mic });
  await tick(20);
  cam.getVideoTracks()[0].end();
  await tick(30);
  const resumed = recorders[recorders.length - 1];
  ok('a new recorder opened on the mic stream', resumed.stream === mic, resumed.stream === mic);
  ok('it records audio, not video', resumed.mimeType.startsWith('audio/'), resumed.mimeType);
  await finish();
  ok('camera:2 declared (video segment + audio segment)', JSON.stringify(takeCalls[0]?.body.streams) === '{"camera":2}', takeCalls);
}

console.log('\n6. a segment the server refuses: given up at once, the stream (all of it lost) is not declared');
{
  reset();
  failUploadIndex = 0;
  await orch.start(base('rec-6', { camera: camStream() }));
  await tick(20);
  const failed = await finish();
  ok('waitForUploads reports 1 failed stream', failed === 1, failed);
  ok('a refusal is not retried (one upload, one part attempt)', uploads.length === 1 && partFailures === 1, { uploads: uploads.length, partFailures });
  ok('server was NOT asked to assemble a take with nothing in it', takeCalls.length === 0, takeCalls);
}

console.log('\n6a. one of two segments refused: the take is declared with that segment LOST, not failed');
{
  reset();
  failUploadIndex = 0;
  const a = camStream();
  await orch.start(base('rec-6a', { camera: a }));
  await tick(20);
  a.getVideoTracks()[0].end();
  await tick(20);
  orch.updateStreams({ camera: camStream() });
  await tick(20);
  const failed = await finish();
  const body = takeCalls[0]?.body;
  ok('declared camera:2 with segment 0 lost, with its timing', JSON.stringify(body?.streams) === '{"camera":2}' && body?.lost?.camera?.length === 1 && body.lost.camera[0].index === 0 && Number.isFinite(body.lost.camera[0].durationMs), body);
  ok('the rest is saved (no failed stream)', failed === 0, failed);
}

console.log('\n6b. a failure on the LAST outstanding stream still settles the take (from settle-path / D-14)');
{
  reset();
  failUploadIndex = 0; failStream = 'camera';
  let settledEvents = 0;
  const off = orch.onComplete(() => { settledEvents++; });
  await orch.start(base('rec-6b', { camera: camStream(), screen: new FakeMediaStream([new FakeTrack('video')]) }));
  await tick(20);
  const failed = await finish();
  off();
  ok('only the camera failed; the run settled instead of hanging', failed === 1 && settledEvents === 1, { failed, settledEvents });
  ok('the screen, which fully landed, was still declared (one bad upload no longer sinks the take)', JSON.stringify(takeCalls[0]?.body.streams) === '{"screen":1}', takeCalls);
}

console.log('\n7. server says 409 (segment still landing), then accepts');
{
  reset();
  takeResponses = [409, 202];
  await orch.start(base('rec-7', { camera: camStream() }));
  await tick(20);
  const failed = await finish();
  ok('retried and succeeded', failed === 0 && takeCalls.length === 2, { failed, calls: takeCalls.length });
}

console.log('\n8. stop pressed while a segment is mid-switch');
{
  reset();
  const a = camStream();
  await orch.start(base('rec-8', { camera: a }));
  await tick(20);
  a.getVideoTracks()[0].end();
  orch.updateStreams({ camera: camStream() }); // replacement queued while the old segment is still flushing
  const failed = await finish();               // stop before the flush lands
  await tick(30);
  ok('exactly one segment, no orphan segment opened after stop', uploads.length === 1, uploads);
  ok('take-complete declares camera:1', failed === 0 && JSON.stringify(takeCalls[0]?.body.streams) === '{"camera":1}', takeCalls);
}

console.log('\n9. an empty segment does not consume an index');
{
  reset();
  const a = camStream();
  await orch.start(base('rec-9', { camera: a }));
  await tick(20);
  emptyNextSegment = true;           // the next recorder produces no data
  a.getVideoTracks()[0].end();
  await tick(20);
  const b = camStream();
  orch.updateStreams({ camera: b });  // opens the empty recorder
  await tick(10);
  b.getVideoTracks()[0].end();        // dies before producing data
  await tick(20);
  orch.updateStreams({ camera: camStream() });
  await tick(20);
  await finish();
  ok('indexes stay contiguous (0,1) with the empty one skipped', uploads.map((u) => u.segmentIndex).join(',') === '0,1', uploads);
  ok('take-complete declares camera:2', JSON.stringify(takeCalls[0]?.body.streams) === '{"camera":2}', takeCalls);
}

console.log('\n10. camera + screen in one take complete together');
{
  reset();
  await orch.start(base('rec-10', { camera: camStream(), screen: new FakeMediaStream([new FakeTrack('video')]) }));
  await tick(20);
  await finish();
  const streams = takeCalls[0]?.body.streams ?? {};
  ok('one take-complete with both streams', takeCalls.length === 1 && streams.camera === 1 && streams.screen === 1, takeCalls);
}

console.log('\n5b. camera off when the mic stream shares the camera stream\'s audio track (the real app)');
{
  reset();
  const cam = camStream();
  const mic = new FakeMediaStream([cam.getAudioTracks()[0]]);
  await orch.start(base('rec-5b', { camera: cam }));
  orch.updateStreams({ camera: cam, audio: mic });
  await tick(20);
  cam.getVideoTracks()[0].end();
  await tick(30);
  const resumed = recorders[recorders.length - 1];
  ok('a new recorder opened on the mic alone', resumed.stream === mic && resumed.state === 'recording', resumed.state);
  await finish();
  ok('camera:2 declared', JSON.stringify(takeCalls[0]?.body.streams) === '{"camera":2}', takeCalls);
}

console.log('\n5c. camera track stopped without an ended event (LiveKit mute) still rotates to the mic');
{
  reset();
  const cam = camStream();
  const mic = new FakeMediaStream([cam.getAudioTracks()[0]]);
  await orch.start(base('rec-5c', { camera: cam }));
  await tick(20);
  cam.getVideoTracks()[0].readyState = 'ended'; // no event, like track.stop()
  orch.updateStreams({ camera: cam, audio: mic });
  await tick(30);
  const resumed = recorders[recorders.length - 1];
  ok('rotated onto the mic', resumed.stream === mic && resumed.state === 'recording');
  await finish();
  ok('camera:2 declared', JSON.stringify(takeCalls[0]?.body.streams) === '{"camera":2}', takeCalls);
}

console.log('\n11. a segment upload that fails once is retried and the take is saved');
{
  reset();
  failUploadIndex = 0; failTimes = 1;
  await orch.start(base('rec-11', { camera: camStream() }));
  await tick(20);
  const failed = await finish();
  ok('saved after a retry of the part, in the same upload', failed === 0 && uploads.length === 1 && partFailures === 1 && JSON.stringify(takeCalls[0]?.body.streams) === '{"camera":1}', { failed, uploads: uploads.length, partFailures });
}

console.log('\n12. a new take started while the last one is still uploading keeps both');
{
  reset();
  failUploadIndex = 0; failTimes = 1; failStream = 'camera'; // take A\'s upload is slowed by one retry
  const settledIds = [];
  const off = orch.onComplete((id) => settledIds.push(id));
  await orch.start(base('rec-12a', { camera: camStream() }));
  await tick(20);
  await orch.stop();
  await orch.start(base('rec-12b', { camera: camStream() }));
  ok('the new take is current', orch.getCurrentRecordingId() === 'rec-12b');
  await tick(20);
  const failed = await finish();
  off();
  const ids = takeCalls.map((c) => c.url.split('/takes/')[1].split('/')[0]).sort();
  ok('each take declared under its own id', JSON.stringify(ids) === '["rec-12a","rec-12b"]', ids);
  ok('both settled, nothing failed', failed === 0 && settledIds.length === 2, { failed, settledIds });
}

console.log('\n13. 202 is not "saved": the client waits for assembly, and a failed assembly is a failure');
{
  reset();
  assembly = 'error';
  await orch.start(base('rec-13', { camera: camStream() }));
  await tick(20);
  const failed = await finish();
  ok('status was polled', statusCalls.length >= 1 && statusCalls[0].endsWith('/api/recordings/takes/rec-13/status'), statusCalls);
  ok('the take counts as failed, so the crash marker stays', failed === 1, failed);
}

console.log('\n14. stop twice at once (the host\'s click and the room\'s echo): both return, one take');
{
  reset();
  await orch.start(base('rec-14', { camera: camStream() }));
  await tick(20);
  let done = 0;
  const first = orch.stop().then(() => { done++; });
  const second = orch.stop().then(() => { done++; });
  const timeout = new Promise((r) => setTimeout(r, 2000, 'timeout'));
  const outcome = await Promise.race([Promise.all([first, second]).then(() => 'both'), timeout]);
  ok('both stop() calls resolve', outcome === 'both' && done === 2, { outcome, done });
  const failed = await orch.waitForUploads();
  ok('one segment, one take-complete', uploads.length === 1 && takeCalls.length === 1 && failed === 0, { uploads: uploads.length, takes: takeCalls.length, failed });
}

console.log('\n15. joining or coming back mid-take: segments are placed on the take\'s timeline');
{
  reset();
  const origin = Date.now() - 7000;
  await orch.start({ ...base('rec-15', { camera: camStream() }), takeOrigin: origin });
  await tick(20);
  const failed = await finish();
  ok('first segment starts ~7s into the take', uploads.length === 1 && uploads[0].segmentStartMs >= 7000 && uploads[0].segmentStartMs < 8000, uploads.map((u) => u.segmentStartMs));
  ok('take-complete carries the take start', takeCalls[0]?.body.startedAt === origin, takeCalls[0]?.body.startedAt);
  ok('nothing failed', failed === 0, failed);
  reset();
  await orch.start({ ...base('rec-15b', { camera: camStream() }), takeOrigin: Date.now() + 60000 });
  await tick(20);
  await finish();
  ok('an origin in the future is clamped to now (offset about 0)', uploads[0]?.segmentStartMs >= 0 && uploads[0]?.segmentStartMs < 50, uploads.map((u) => u.segmentStartMs));
}

console.log('\n16. the network drops mid-take: recording carries on, the line says offline, the take is saved once back');
{
  reset();
  const seen = [];
  const off = orch.onProgress((entries) => seen.push(entries.map((e) => `${e.status}:${e.offline ? 'offline' : 'online'}`).join(',')));
  const a = camStream();
  await orch.start(base('rec-16', { camera: a }));
  await tick(10);
  netDown = true;
  fire('offline');
  await tick(20);
  ok('still recording while offline', orch.isRecording() && recorders[recorders.length - 1].state === 'recording');
  ok('progress says recording + offline', seen.includes('recording:offline'), seen.slice(-3));
  const stopped = orch.stop();
  await stopped;
  await tick(1500);
  ok('nothing was declared while offline', takeCalls.length === 0, takeCalls.length);
  ok('after the take, still offline and waiting (not failed)', seen.at(-1) === 'uploading:offline', seen.slice(-2));
  netDown = false;
  fire('online');
  const failed = await orch.waitForUploads();
  off();
  ok('back online: uploaded and declared, nothing lost', failed === 0 && JSON.stringify(takeCalls[0]?.body.streams) === '{"camera":1}' && !takeCalls[0]?.body.lost?.camera, takeCalls[0]?.body);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
