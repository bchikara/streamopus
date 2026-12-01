// Standalone check for error reporting (services/monitoring). No Sentry, no network: a fake sink
// stands in for Sentry and receives exactly what would be sent.
//
//   run (from backend/):  npx tsx src/services/monitoring/__checks__/sentry-scrub.check.ts
//
// Asserts: emails, bearer/JWT tokens, secret query values and IPs are removed from text; personal and
// secret keys are dropped at any depth; request bodies, cookies, query strings and auth headers go;
// the user is kept by id only; ids are hashed stably and never appear raw; a failing queue job is
// reported once with feature / queue / jobId / hashed session tags and its step breadcrumbs, then
// rethrown; the failed handler's logger echo is dropped; a socket handler that throws or rejects is
// reported with the event and hashed session, without crashing; a timed loop's failure is reported.

import { REDACTED, hashId, scrubEvent, scrubText, scrubValue, type ScrubbableEvent } from '../scrub';
import { reportLogged, setSink, type Report } from '../reporter';
import { step } from '../context';
import { monitorQueue, runTick } from '../jobs';
import { instrumentSocket } from '../sockets';
import { counters, workerBeats } from '../signals';
import { hashed, setHashKey } from '../tags';

let n = 0;
let fail = 0;
const t = (name: string, ok: boolean, extra?: unknown): void => {
  n++;
  if (!ok) fail++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra !== undefined && !ok ? `  ${JSON.stringify(extra)}` : ''}\n`);
};
const sent: Report[] = [];
setSink((r) => sent.push(r));
setHashKey('check-secret');

function textRules(): void {
  const s = scrubText('Invite to sam.lee+cue@gmail.com failed from 203.0.113.9 with Bearer abc.def-123 and eyJhbGciOiJIUzI1NiJ9.eyJ1c2VySWQiOiIxIn0.c2lnbmF0dXJlMTIz at /join?token=s3cr3t&x=1');
  t('email removed', !s.includes('gmail.com') && s.includes(REDACTED), s);
  t('IPv4 removed', !s.includes('203.0.113.9'), s);
  t('bearer token removed', !s.includes('abc.def-123'), s);
  t('JWT removed', !s.includes('eyJhbGciOiJIUzI1NiJ9'), s);
  t('secret query value removed, other params kept', !s.includes('s3cr3t') && s.includes('x=1'), s);
  t('IPv6 removed', !scrubText('from 2001:0db8:85a3:0000:0000:8a2e:0370:7334').includes('2001:0db8'));
  t('ordinary text untouched', scrubText('Take assembly failed: ffmpeg exited 1') === 'Take assembly failed: ffmpeg exited 1');
  const push = scrubText('egress failed: rtmp://a.rtmp.youtube.com/live2/SENTINEL-KEY-1 and rtmps://user:pw@ingest.example.net:443/app/SENTINEL-KEY-2, srt://srt.example.net:9000?streamid=SENTINEL-KEY-3');
  t('stream push addresses keep only the host', !push.includes('SENTINEL') && !push.includes('pw@') && push.includes('rtmp://a.rtmp.youtube.com/') && push.includes('rtmps://ingest.example.net:443/'), push);
  const keyed = scrubValue({ keyCipher: 'abc', addUrls: ['x'], streamKey: 'k' }) as Record<string, unknown>;
  t('stream key fields dropped', keyed.keyCipher === REDACTED && keyed.addUrls === REDACTED && keyed.streamKey === REDACTED, keyed);
  const v = scrubValue({ jobId: '42', guest: { name: 'Sam Lee', email: 'x@y.co', note: 'call 10.0.0.1' }, list: [{ accessToken: 'zzz' }], userName: 'Sam' }) as Record<string, unknown>;
  const g = v.guest as Record<string, unknown>;
  t('name and email keys dropped at depth', g.name === REDACTED && g.email === REDACTED, v);
  t('text values scrubbed at depth', g.note === `call ${REDACTED}`, g);
  t('token keys in arrays dropped', (v.list as Array<Record<string, unknown>>)[0].accessToken === REDACTED);
  t('userName dropped, jobId kept', v.userName === REDACTED && v.jobId === '42');
}

function eventRules(): void {
  const e: ScrubbableEvent = {
    message: 'Failed for ana@example.org',
    user: { id: 'u1', email: 'ana@example.org', ip_address: '198.51.100.7', username: 'Ana' } as ScrubbableEvent['user'],
    request: { url: 'https://api.cue/api/review/abc?token=t0k', query_string: 'token=t0k', cookies: { a: 'b' }, data: { password: 'p' }, headers: { authorization: 'Bearer x', cookie: 'c=1', 'x-forwarded-for': '1.2.3.4', 'user-agent': 'UA' } },
    exception: { values: [{ value: 'E11000 dup key { email: "ana@example.org" }' }] },
    breadcrumbs: [{ message: 'GET /api/user?email=ana@example.org', data: { url: 'https://x/?code=123', from: '192.0.2.1' } }],
    extra: { recipient: 'ana@example.org', displayName: 'Ana' },
    tags: { feature: 'invites' },
    server_name: 'my-laptop.local',
  };
  scrubEvent(e);
  const all = JSON.stringify(e);
  t('no email anywhere in the event', !all.includes('ana@example.org'), all);
  t('no IP anywhere in the event', !all.includes('198.51.100.7') && !all.includes('1.2.3.4') && !all.includes('192.0.2.1'), all);
  t('user kept by id only', JSON.stringify(e.user) === '{"id":"u1"}', e.user);
  t('request body, cookies, query string removed', e.request?.data === undefined && e.request?.cookies === undefined && e.request?.query_string === undefined);
  t('url without query', e.request?.url === 'https://api.cue/api/review/abc', e.request?.url);
  t('only safe headers kept', JSON.stringify(e.request?.headers) === '{"user-agent":"UA"}', e.request?.headers);
  t('breadcrumb query secret removed', !all.includes('code=123'));
  t('extra displayName dropped', (e.extra as Record<string, unknown>).displayName === REDACTED);
  t('server name dropped', e.server_name === undefined);
  t('feature tag kept', (e.tags as Record<string, unknown>).feature === 'invites');
}

function hashRules(): void {
  t('hash is stable', hashId('65f0c', 'k') === hashId('65f0c', 'k'));
  t('hash depends on the key', hashId('65f0c', 'k') !== hashId('65f0c', 'other'));
  t('hash is 12 hex', /^[0-9a-f]{12}$/.test(hashId('65f0c', 'k') ?? ''));
  t('no id, no hash', hashId(undefined, 'k') === undefined && hashId('', 'k') === undefined);
}

type Handler = (...a: unknown[]) => unknown;
function fakeQueue(name: string) {
  const handlers: Record<string, Handler[]> = {};
  return {
    name,
    on(ev: string, fn: Handler) { (handlers[ev] ??= []).push(fn); return this; },
    emit(ev: string, ...a: unknown[]) { (handlers[ev] ?? []).forEach((fn) => fn(...a)); },
    getJobCounts: async () => ({}), getWaiting: async () => [],
  };
}

async function jobRules(): Promise<void> {
  sent.length = 0;
  const queue = fakeQueue('take-assembly');
  const watch = monitorQueue(queue as never);
  const job = { id: 77, attemptsMade: 0, data: { sessionId: 'sess-raw-1', recordingId: 'rec-raw-1', userId: 'u', email: 'host@example.com' } };
  let threw = false;
  try {
    await watch(async () => { step('assemble stream', { stream: 'camera' }); throw new Error('ffmpeg exited 1'); })(job as never);
  } catch { threw = true; }
  t('job error rethrown (Bull still retries)', threw);
  t('job error reported once', sent.length === 1, sent.length);
  const r = sent[0];
  t('tags: feature, queue, jobId', r?.tags.feature === 'take-assembly' && r.tags.queue === 'take-assembly' && r.tags.jobId === '77', r?.tags);
  t('tags: session and recording hashed', r?.tags.session === hashed('sess-raw-1') && r.tags.recording === hashed('rec-raw-1'));
  t('raw ids and email never in the report', !JSON.stringify(r).includes('sess-raw-1') && !JSON.stringify(r).includes('rec-raw-1') && !JSON.stringify(r).includes('host@example.com'));
  t('breadcrumbs: start, the job step, the throw', r?.crumbs.map((c) => c.message).join('|') === 'job started|assemble stream|job threw', r?.crumbs);
  reportLogged('Take assembly failed', { jobId: 77, error: 'ffmpeg exited 1' });
  t('failed-handler logger echo dropped', sent.length === 1, sent.length);
  queue.emit('failed', job, new Error('ffmpeg exited 1'));
  t('failed job counted for the failure-rate alert', (counters()['queue-failed:take-assembly']?.last15m ?? 0) === 1);
  const ok = await watch(async () => 'done')(job as never);
  t('successful job returns its value, nothing reported', ok === 'done' && sent.length === 1);
  reportLogged('Unrelated failure', new Error('other'));
  t('other logger.error still reported', sent.length === 2);
}

async function socketAndTickRules(): Promise<void> {
  sent.length = 0;
  const listeners: Record<string, Handler> = {};
  const socket = { on(ev: string, fn: Handler) { listeners[ev] = fn; return socket; } };
  instrumentSocket(socket as never);
  socket.on('stage:set', () => { throw new Error('bad stage'); });
  socket.on('scene:set', async () => { throw new Error('bad scene'); });
  let crashed = false;
  try { listeners['stage:set']({ sessionId: 'sess-raw-2' }); } catch { crashed = true; }
  await listeners['scene:set']({ sessionId: 'sess-raw-2' });
  await new Promise((r) => setTimeout(r, 10));
  t('throwing socket handler does not crash the process', !crashed);
  t('sync and async socket errors reported', sent.length === 2, sent.length);
  t('socket tags: feature, event, hashed session', sent[0]?.tags.feature === 'socket' && sent[0].tags.event === 'stage:set' && sent[0].tags.session === hashed('sess-raw-2'), sent[0]?.tags);
  t('socket report has no raw session id', !JSON.stringify(sent).includes('sess-raw-2'));
  sent.length = 0;
  await runTick('upload-watch', async () => { throw new Error('mongo timeout'); });
  t('timed loop failure reported with its feature', sent.length === 1 && sent[0].tags.feature === 'upload-watch', sent[0]?.tags);
  t('timed loop heartbeat shows the error', workerBeats().find((w) => w.name === 'upload-watch')?.beat.lastError === 'mongo timeout');
}

void (async () => {
  textRules();
  eventRules();
  hashRules();
  await jobRules();
  await socketAndTickRules();
  process.stdout.write(`\n${n - fail} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
