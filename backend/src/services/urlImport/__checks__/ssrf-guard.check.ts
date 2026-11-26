// Standalone check for imports from a link: which addresses may be reached, and the download itself
// (services/urlImport/ssrfGuard.ts, safeFetch.ts).
//
//   run (from backend/):  npx tsx src/services/urlImport/__checks__/ssrf-guard.check.ts
//
// Asserts: every private, loopback, link-local, CGNAT, multicast, reserved and documentation range is refused
// in IPv4 and IPv6, also when IPv4 hides in IPv6 (mapped, NAT64, 6to4); public addresses pass; a name that
// resolves to any inside address is refused; the connection goes to the address checked (a second, inside DNS
// answer is never used); redirects are checked hop by hop (to loopback, to file://, too many); odd ports,
// credentials, oversize files (declared and streamed), web pages and silent servers are stopped.
// A local HTTP server stands in for the internet: the check's fake DNS maps test names to 127.0.0.1 and its
// policy lets exactly that one address through, so every other inside address still meets the real rules.

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { blockedReason, parseIPv6, resolvePublic, type LookupAll } from '../ssrfGuard';
import { checkHop, ImportError, openSafe, saveBody, type FetchPolicy } from '../safeFetch';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean, extra?: unknown): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${extra !== undefined ? `  ${JSON.stringify(extra)}` : ''}\n`);
};

function ranges(): void {
  const blocked = [
    '0.0.0.0', '10.0.0.1', '10.255.255.255', '100.64.0.1', '100.127.255.254', '127.0.0.1', '127.8.9.10', '169.254.169.254',
    '172.16.0.1', '172.31.255.255', '192.0.0.8', '192.0.2.5', '192.168.1.1', '198.18.0.1', '198.19.255.1', '198.51.100.7',
    '203.0.113.9', '224.0.0.1', '239.255.255.250', '240.0.0.1', '255.255.255.255',
    '::', '::1', '[::1]', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '::ffff:169.254.169.254', '::127.0.0.1',
    'fc00::1', 'fd12:3456:789a::1', 'fe80::1', 'fe80::1%en0', 'febf::1', 'fec0::1', 'ff02::1', '2001:db8::1',
    '64:ff9b::7f00:1', '64:ff9b::a00:1', '64:ff9b:1::1', '2002:7f00:1::1', '2002:c0a8:101::1', '2001::1', '100::1', '3fff::1',
  ];
  for (const ip of blocked) t(`blocked ${ip}`, blockedReason(ip) !== null, blockedReason(ip));
  const allowed = ['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.32.0.1', '172.15.255.255', '100.128.0.1', '11.0.0.1', '2606:4700:4700::1111', '2a00:1450:4001:80b::200e', '::ffff:8.8.8.8', '64:ff9b::808:808', '2002:808:808::1'];
  for (const ip of allowed) t(`public ${ip}`, blockedReason(ip) === null, blockedReason(ip));
  for (const bad of ['localhost', 'example.com', '1.2.3', '256.1.1.1', '1:2:3:4:5:6:7:8:9', ':::1', '']) t(`not an address ${JSON.stringify(bad)}`, blockedReason(bad) !== null);
  const mapped = parseIPv6('::ffff:1.2.3.4');
  t('parse v4 tail', mapped !== null && mapped.slice(10).join('.') === '255.255.1.2.3.4');
}

async function resolving(): Promise<void> {
  const fake = (table: Record<string, string[]>): LookupAll => async (host) => (table[host] ?? []).map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  const dns = fake({ 'cdn.test': ['93.184.216.34'], 'mixed.test': ['93.184.216.34', '10.0.0.5'], 'v6.test': ['fd00::1'], 'meta.test': ['169.254.169.254'] });
  t('public name resolves', (await resolvePublic('cdn.test', dns)).address === '93.184.216.34');
  const refuses = async (host: string) => { try { await resolvePublic(host, dns); return false; } catch { return true; } };
  t('name with one inside address refused', await refuses('mixed.test'));
  t('name to unique-local v6 refused', await refuses('v6.test'));
  t('name to metadata address refused', await refuses('meta.test'));
  t('unknown name refused', await refuses('nothing.test'));
  t('loopback literal refused', await refuses('127.0.0.1'));
  t('bracketed v6 loopback literal refused', await refuses('[::1]'));
  t('an open policy (URL_IMPORT_ALLOW_PRIVATE) lets a test reach loopback', (await resolvePublic('127.0.0.1', dns, () => null)).address === '127.0.0.1');
}

function hops(): void {
  const refused = (u: string) => { try { checkHop(new URL(u), [80, 443]); return false; } catch (e) { return e instanceof ImportError; } };
  t('https:443 ok', !refused('https://cdn.test/a.mp4'));
  t('http:80 ok', !refused('http://cdn.test/a.mp4'));
  t('port 8080 refused', refused('http://cdn.test:8080/a.mp4'));
  t('port 22 refused', refused('https://cdn.test:22/a.mp4'));
  t('file: refused', refused('file:///etc/passwd'));
  t('ftp: refused', refused('ftp://cdn.test/a.mp4'));
  t('credentials refused', refused('https://user:pw@cdn.test/a.mp4'));
}

/** One test server: routes by path. */
function serve(): Promise<{ port: number; close: () => void; hits: string[] }> {
  const hits: string[] = [];
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(4000, 1)]);
  const server = http.createServer((req, res) => {
    hits.push(req.url ?? '');
    const port = (server.address() as AddressInfo).port;
    const at = (p: string) => `http://files.test:${port}${p}`;
    switch (req.url) {
      case '/file.mp4': res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': mp4.length }); res.end(mp4); return;
      case '/hop': res.writeHead(302, { Location: at('/file.mp4') }); res.end(); return;
      case '/to-loopback': res.writeHead(302, { Location: `http://127.0.0.2:${port}/file.mp4` }); res.end(); return;
      case '/to-v6': res.writeHead(301, { Location: `http://[::1]:${port}/file.mp4` }); res.end(); return;
      case '/to-meta': res.writeHead(307, { Location: 'http://169.254.169.254/latest/meta-data/' }); res.end(); return;
      case '/to-inside-name': res.writeHead(302, { Location: `http://inside.test:${port}/file.mp4` }); res.end(); return;
      case '/to-file': res.writeHead(302, { Location: 'file:///etc/passwd' }); res.end(); return;
      case '/loop': res.writeHead(302, { Location: at('/loop') }); res.end(); return;
      case '/page': res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><html><body>Sign in</body></html>'); return;
      case '/big': res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': 10_000_000 }); res.end(); return;
      case '/stream-big': res.writeHead(200, { 'Content-Type': 'video/mp4' }); res.write(mp4); res.end(Buffer.alloc(20_000, 2)); return;
      case '/silent': return;
      case '/private': res.writeHead(403); res.end(); return;
      default: res.writeHead(404); res.end();
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ port: (server.address() as AddressInfo).port, close: () => { server.closeAllConnections(); server.close(); }, hits })));
}

/** Fake DNS: files.test -> loopback, inside.test -> 10.0.0.1; rebind.test answers loopback, then 10.0.0.9. */
function testPolicy(port: number, lookups: string[], overrides: Partial<FetchPolicy> = {}): FetchPolicy {
  let rebinds = 0;
  const lookup: LookupAll = async (host) => {
    lookups.push(host);
    if (host === 'files.test') return [{ address: '127.0.0.1', family: 4 }];
    if (host === 'inside.test') return [{ address: '10.0.0.1', family: 4 }];
    if (host === 'rebind.test') return [{ address: rebinds++ === 0 ? '127.0.0.1' : '10.0.0.9', family: 4 }];
    return [];
  };
  // The real rules, except the one loopback address and port the test server listens on.
  const blocked = (ip: string) => (ip === '127.0.0.1' ? null : blockedReason(ip));
  return { lookup, blocked, ports: [80, 443, port], maxRedirects: 5, answerTimeoutMs: 1500, idleTimeoutMs: 1500, totalTimeoutMs: 5000, maxBytes: 1_000_000, ...overrides };
}

async function attempt(url: string, policy: FetchPolicy): Promise<{ ok: boolean; code?: string; file?: string; bytes?: number }> {
  const file = path.join(os.tmpdir(), `ssrf-check-${process.pid}-${Math.random().toString(36).slice(2)}`);
  const abort = new AbortController();
  try {
    const { res } = await openSafe(url, policy, abort.signal);
    const bytes = await saveBody(res, file, policy, () => undefined);
    return { ok: true, file, bytes };
  } catch (e) {
    return { ok: false, code: e instanceof ImportError ? e.code : `other:${(e as Error).message}` };
  } finally {
    abort.abort();
    fs.rmSync(file, { force: true });
  }
}

async function downloads(): Promise<void> {
  const srv = await serve();
  const lookups: string[] = [];
  const p = testPolicy(srv.port, lookups);
  const u = (path: string, host = 'files.test') => `http://${host}:${srv.port}${path}`;
  try {
    const ok = await attempt(u('/file.mp4'), p);
    t('direct file downloads', ok.ok && ok.bytes === 4012, ok);
    t('connected to the checked address (the test name exists in no real DNS)', srv.hits.includes('/file.mp4'));
    const hop = await attempt(u('/hop'), p);
    t('redirect to a public file followed', hop.ok && hop.bytes === 4012, hop);
    const before = srv.hits.length;
    for (const [path, name] of [['/to-loopback', 'redirect to 127.0.0.2'], ['/to-v6', 'redirect to [::1]'], ['/to-meta', 'redirect to metadata address'], ['/to-inside-name', 'redirect to a name inside']]) {
      const r = await attempt(u(path), p);
      t(`${name} refused`, !r.ok && r.code === 'blocked', r);
    }
    t('no request reached a refused hop', srv.hits.length === before + 4, srv.hits.slice(before));
    const file = await attempt(u('/to-file'), p);
    t('redirect to file:// refused', !file.ok && file.code === 'blocked', file);
    const loop = await attempt(u('/loop'), p);
    t('redirect loop stopped', !loop.ok && loop.code === 'redirects', loop);
    lookups.length = 0;
    const rebind = await attempt(u('/file.mp4', 'rebind.test'), p);
    t('rebinding name: resolved once, connected to the checked address', rebind.ok && lookups.filter((h) => h === 'rebind.test').length === 1, { rebind, lookups });
    const rebind2 = await attempt(u('/file.mp4', 'rebind.test'), p);
    t('rebinding name: its inside answer is refused next time', !rebind2.ok && rebind2.code === 'blocked', rebind2);
    const page = await attempt(u('/page'), p);
    t('web page stopped', !page.ok && page.code === 'not-media', page);
    const big = await attempt(u('/big'), p);
    t('declared oversize stopped before download', !big.ok && big.code === 'too-large', big);
    const streamBig = await attempt(u('/stream-big'), testPolicy(srv.port, [], { maxBytes: 10_000 }));
    t('streamed oversize stopped', !streamBig.ok && streamBig.code === 'too-large', streamBig);
    const silent = await attempt(u('/silent'), p);
    t('silent server times out', !silent.ok && silent.code === 'timeout', silent);
    const priv = await attempt(u('/private'), p);
    t('403 is a plain http failure', !priv.ok && priv.code === 'http', priv);
    const port = await attempt(u('/file.mp4'), testPolicy(srv.port, [], { ports: [80, 443] }));
    t('odd port refused by the default ports', !port.ok && port.code === 'blocked', port);
    const real = await attempt(u('/file.mp4', '127.0.0.1'), testPolicy(srv.port, [], { blocked: blockedReason }));
    t('loopback refused by the real rules', !real.ok && real.code === 'blocked', real);
  } finally {
    srv.close();
  }
}

async function main(): Promise<void> {
  ranges();
  await resolving();
  hops();
  await downloads();
  process.stdout.write(`${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

void main();
