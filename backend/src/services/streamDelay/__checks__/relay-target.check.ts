// The delay relay never lets ffmpeg reach inside the network (security review 2026-12-12, SSRF):
// a platform name is resolved once, every address must be public, ffmpeg gets the pinned address (rtmp),
// rtmps only to the platforms' own ingest hosts, and a name that rebinds to 127.0.0.1 or 10.x after the
// check never reaches ffmpeg (the relay's real spawn path, with a fake ffmpeg that records its arguments).
//
//   run (from backend/):  npx tsx src/services/streamDelay/__checks__/relay-target.check.ts

import { pinTarget, RTMPS_INGEST_HOSTS } from '../target';
import { DelayRelay, type RelayDeps } from '../relay';
import type { LookupAll } from '../../urlImport/ssrfGuard';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

const fixed = (map: Record<string, string[]>): LookupAll => async (host) => (map[host] ?? []).map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
/** Answers a public address first, then the given inside address (DNS rebinding). */
function rebinding(inside: string): { lookup: LookupAll; calls: () => number } {
  let n = 0;
  return { lookup: async () => { n += 1; return [{ address: n === 1 ? '93.184.216.34' : inside, family: 4 }]; }, calls: () => n };
}

async function pinning(): Promise<void> {
  const pub = fixed({ 'live.example.com': ['93.184.216.34'], 'a.rtmp.youtube.com': ['142.250.1.1'], 'b.rtmp.youtube.com': ['142.250.1.2'], 'a.rtmps.youtube.com': ['142.250.1.3'], 'cdn.example.com': ['93.184.216.35'] });
  const a = await pinTarget('rtmp://live.example.com:1935/app/KEY', pub, false);
  t('rtmp: pinned to the checked address, port kept', a.ok && a.target.url === 'rtmp://93.184.216.34:1935/app/KEY');
  t('rtmp: the name goes only as tcUrl/app/playpath', a.ok && a.target.tcUrl === 'rtmp://live.example.com:1935/app' && a.target.app === 'app' && a.target.playpath === 'KEY');
  const yb = await pinTarget('rtmp://b.rtmp.youtube.com/live2?backup=1/KEY', pub, false);
  t("YouTube's backup address: app keeps ?backup=1, the key is the playpath", yb.ok && yb.target.url === 'rtmp://142.250.1.2/live2?backup=1/KEY' && yb.target.app === 'live2?backup=1' && yb.target.playpath === 'KEY');
  const s = await pinTarget('rtmps://a.rtmps.youtube.com:443/live2/KEY', pub, false);
  t('rtmps to a platform ingest host: allowed (TLS needs the name)', s.ok && s.target.url === 'rtmps://a.rtmps.youtube.com:443/live2/KEY' && !s.target.tcUrl);
  const c = await pinTarget('rtmps://cdn.example.com/app/KEY', pub, false);
  t('rtmps to a custom server: refused for a relay, in plain words', !c.ok && /custom rtmps/.test(c.reason));
  t('srt: refused for a relay', !(await pinTarget('srt://live.example.com:9000?streamid=k', pub, false)).ok);
  t('every known rtmps host is anchored', RTMPS_INGEST_HOSTS.every((re) => re.source.startsWith('^') && re.source.endsWith('$')));
  t('a look-alike host is not a platform', !RTMPS_INGEST_HOSTS.some((re) => re.test('a.rtmps.youtube.com.evil.example')) && !RTMPS_INGEST_HOSTS.some((re) => re.test('evilcontribute.live-video.net.example')));
}

async function refusals(): Promise<void> {
  const inside = fixed({ loop: ['127.0.0.1'], ten: ['10.1.2.3'], meta: ['169.254.169.254'], mixed: ['93.184.216.34', '10.0.0.5'], v6: ['::1'], none: [] });
  for (const [name, why] of [['loop', 'loopback'], ['ten', '10.x'], ['meta', 'cloud metadata'], ['mixed', 'one inside address among public ones'], ['v6', 'IPv6 loopback'], ['none', 'no address']] as const) {
    const r = await pinTarget(`rtmp://${name}/app/KEY`, inside, false);
    t(`refused: ${why}`, !r.ok && /private network|cannot be checked/.test(r.reason));
  }
  const literal = await pinTarget('rtmp://10.0.0.7/app/KEY', fixed({}), false);
  t('refused: a private address written as the host', !literal.ok);
  const dns = await pinTarget('rtmp://x/app/K', async () => { throw new Error('ENOTFOUND'); }, false);
  t('refused: a name that does not resolve', !dns.ok);
  const dev = await pinTarget('rtmp://loop/app/KEY', inside, true);
  t('explicit development may use a local server (still pinned)', dev.ok && dev.target.url === 'rtmp://127.0.0.1/app/KEY');
}

/** The relay's own path: the send stage's arguments never hold the name or an inside address. */
async function rebindNeverReachesFfmpeg(inside: string): Promise<void> {
  const dns = rebinding(inside);
  const spawned: string[][] = [];
  const files = new Map<string, string>([['/b/1/live.m3u8', `#EXTM3U\n${Array.from({ length: 8 }, (_, i) => `#EXTINF:2.0,\ns${i}.ts`).join('\n')}`]]);
  const deps: RelayDeps = {
    spawn: (args) => { spawned.push(args); return { kill: () => undefined }; },
    readText: async (f) => files.get(f) ?? null, removeDir: async () => undefined, makeDir: async () => undefined, closePlaylist: async () => undefined,
    pin: (url) => pinTarget(url, dns.lookup, false), now: () => 0,
  };
  const relay = new DelayRelay({ id: 'x', pullUrl: 'rtmp://media/delay/d-x', target: 'rtmp://rebind.example/app/KEY', backupUrl: null, backupMode: 'off', delaySec: 10, platform: 'Custom' }, '/b', deps, 0);
  await relay.step(0);
  await relay.step(1000);
  const send = spawned.find((a) => a.includes('-live_start_index')) ?? [];
  const out = send[send.length - 1] ?? '';
  t(`rebinding to ${inside}: ffmpeg gets the address checked first`, out === 'rtmp://93.184.216.34/app/KEY', out);
  // The name appears once, as the tcUrl string sent inside the RTMP connect: never as an address ffmpeg opens.
  const named = send.map((a, i) => (a.includes('rebind.example') ? send[i - 1] : null)).filter((x) => x !== null);
  t(`rebinding to ${inside}: the name is never an address ffmpeg resolves`, named.length === 1 && named[0] === '-rtmp_tcurl', JSON.stringify(named));
  t(`rebinding to ${inside}: the inside address never appears`, !send.some((a) => a.includes(inside)));
  // A later push (a reconnect) resolves again: now the inside address is refused, nothing is spawned.
  const before = spawned.length;
  relay.retryNow(2000);
  (relay as unknown as { bChild: null }).bChild = null;
  await relay.step(2000);
  t(`rebinding to ${inside}: the next push is refused, nothing started`, spawned.length === before && relay.status().state === 'failed', relay.status().state);
}

void (async () => {
  await pinning();
  await refusals();
  await rebindNeverReachesFfmpeg('127.0.0.1');
  await rebindNeverReachesFfmpeg('10.0.0.8');
  process.stdout.write(`\n${failed ? `${failed} FAILED` : 'ALL PASS'}\n`);
  process.exit(failed ? 1 : 0);
})();
