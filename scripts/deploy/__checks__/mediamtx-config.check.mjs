// The production media server only takes pushes from Cue's publish account (security review 2026-12-02).
//
//   run (from backend/):  npx tsx ../scripts/deploy/__checks__/mediamtx-config.check.mjs
//
// Checks deploy/mediamtx/mediamtx.yml (publish auth, read-only everyone else, no takeover, only Cue's
// paths, no RTSP/WebRTC/SRT/API), the self-hosted compose wiring (that config, the password from env,
// RTMP on loopback), that the app compose exposes no media server, and that the backend adds the
// publish login to every push (backend/src/utils/mediaPublish.ts).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const require = createRequire(import.meta.url);
const yaml = require(require.resolve('js-yaml', { paths: [root] }));
const { withPublishLogin } = await import(path.join(root, 'backend/src/utils/mediaPublish.ts'));

let n = 0;
let fail = 0;
const t = (name, ok, extra) => {
  n++;
  if (!ok) fail++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra !== undefined && !ok ? `  ${JSON.stringify(extra)}` : ''}\n`);
};
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
// MediaMTX reads YAML 1.1 (no = false); js-yaml reads YAML 1.2 (no = the string).
const off = (v) => v === false || v === 'no';

const cfg = yaml.load(read('deploy/mediamtx/mediamtx.yml'));
const users = cfg.authInternalUsers ?? [];
const actions = (u) => (u.permissions ?? []).map((p) => p.action);
const publishers = users.filter((u) => actions(u).includes('publish'));
const PRIVATE = /^(127\.|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|::1\/)/;

t('auth is internal', cfg.authMethod === 'internal', cfg.authMethod);
t('exactly one account may publish', publishers.length === 1, publishers.map((u) => u.user));
const pub = publishers[0] ?? {};
t('the publisher is a named account, not any', pub.user && pub.user !== 'any', pub.user);
const pubPerms = pub.permissions ?? [];
t('the publisher publishes, and reads only delay paths (the stream delay relay)', pubPerms.length === 2 && pubPerms.some((p) => p.action === 'publish' && !p.path) && pubPerms.some((p) => p.action === 'read' && p.path === '~^delay/'), pubPerms);
t('no plain password in the file (an unmatchable sha256 until MTX_AUTHINTERNALUSERS_0_PASS)', typeof pub.pass === 'string' && pub.pass.startsWith('sha256:'), pub.pass);
t('the publisher is the first account (MTX_AUTHINTERNALUSERS_0_PASS sets its password)', users.indexOf(pub) === 0);
t('the publisher is limited to private addresses', Array.isArray(pub.ips) && pub.ips.length > 0 && pub.ips.every((ip) => PRIVATE.test(ip)), pub.ips);
const anyUsers = users.filter((u) => u.user === 'any');
t('everyone else may only read', anyUsers.length === 1 && actions(anyUsers[0]).every((a) => a === 'read'), anyUsers.map(actions));
t('everyone else never reads a delay path (the show before its delay)', anyUsers.length === 1 && (anyUsers[0].permissions ?? []).every((p) => typeof p.path === 'string' && !new RegExp(p.path.slice(1)).test('delay/d-abc')), anyUsers[0]?.permissions);
t('no other account has rights', users.every((u) => u === pub || u.user === 'any'), users.map((u) => u.user));
t('a running publisher cannot be replaced (overridePublisher: no)', off(cfg.pathDefaults?.overridePublisher));
t('RTSP, WebRTC and SRT are off (readers get HLS only)', off(cfg.rtsp) && off(cfg.webrtc) && off(cfg.srt));
t('control API, metrics, pprof and playback are off', off(cfg.api) && off(cfg.metrics) && off(cfg.pprof) && off(cfg.playback));
const pathKeys = Object.keys(cfg.paths ?? {});
t('only the test-stream, audience and delay paths exist', pathKeys.length === 3 && pathKeys.every((k) => /^~\^(live|audience|delay)\//.test(k)) && !pathKeys.includes('all') && !pathKeys.includes('all_others'), pathKeys);
t('path patterns are anchored at the end', pathKeys.every((k) => k.endsWith('\\z')), pathKeys);
t('HLS is limited to the app origin', Array.isArray(cfg.hlsAllowOrigins) && !cfg.hlsAllowOrigins.includes('*'), cfg.hlsAllowOrigins);

const self = yaml.load(read('deploy/compose.selfhost.yml'));
const mtx = self.services?.mediamtx ?? {};
const env = mtx.environment ?? {};
t('self-host compose mounts the production config, not the dev one', (mtx.volumes ?? []).some((v) => v.startsWith('./mediamtx/mediamtx.yml:')) && !(mtx.volumes ?? []).some((v) => v.startsWith('../mediamtx.yml')), mtx.volumes);
t('self-host compose sets the publish password from MEDIA_PUBLISH_PASS (required)', /\$\{MEDIA_PUBLISH_PASS:\?/.test(String(env.MTX_AUTHINTERNALUSERS_0_PASS ?? '')), env.MTX_AUTHINTERNALUSERS_0_PASS);
t('RTMP is published on loopback only', (mtx.ports ?? []).filter((p) => String(p).includes('1935')).every((p) => String(p).startsWith('127.0.0.1:')), mtx.ports);
t('self-host compose pins a MediaMTX that reads array settings from env (1.21+)', /mediamtx:1\.(2\d|[3-9]\d)\./.test(mtx.image ?? ''), mtx.image);

const app = read('deploy/compose.app.yml');
t('app compose exposes no media server', !/mediamtx|1935/.test(app));

t('push gets the login', withPublishLogin('rtmp://127.0.0.1:1935/audience/k', 'cue-publisher', 'p@ss') === 'rtmp://127.0.0.1:1935/audience/k?user=cue-publisher&pass=p%40ss');
t('no password configured: address unchanged (local dev)', withPublishLogin('rtmp://h/live/k', 'cue-publisher', '') === 'rtmp://h/live/k');
t('existing query kept', withPublishLogin('rtmp://h/live/k?x=1', 'u', 'p') === 'rtmp://h/live/k?x=1&user=u&pass=p');
const feed = read('backend/src/services/audience/feed.ts');
const test = read('backend/src/controllers/testStreamController.ts');
t('the audience push carries the login', /withPublishLogin\([^)]*MEDIA_PUBLISH_PASS\)/.test(feed));
t('the test-stream push carries the login', /withPublishLogin\(`\$\{base\}\/\$\{key\}`, env\.MEDIA_PUBLISH_USER, env\.MEDIA_PUBLISH_PASS\)/.test(test));

process.stdout.write(`\n${n - fail} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
