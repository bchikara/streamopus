// Standalone check for imports from Google Drive and Dropbox (services/urlImport/cloudSources.ts, safeFetch.ts).
//
//   run (from backend/):  npx tsx src/services/urlImport/__checks__/cloud-import.check.ts
//
// Asserts: picker results are read strictly (Drive ids, Google Docs and folders refused, at most 10 files,
// Dropbox links only on Dropbox hosts and https, preview links turned into downloads, a local test server only
// with the test-only override); the Picker app id comes from the client id; the download policy keeps Drive and
// Dropbox on their own hosts at every redirect; the Google token goes to www.googleapis.com only and is never
// sent to a host a redirect points at; a cancelled download stops with 'cancelled'.
// No outside service is called: a local HTTP server stands in for Google and Dropbox, and the check's fake DNS
// maps their names to 127.0.0.1.

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { LookupAll } from '../ssrfGuard';
import { ImportError, openSafe, saveBody, type FetchPolicy } from '../safeFetch';
import { cloudHostAllowed, cloudPolicy, driveAuthHost, driveFileUrl, looksLikeToken, MAX_PICKS, parseDrivePicks, parseDropboxPicks, pickerAppId } from '../cloudSources';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean, extra?: unknown): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${extra !== undefined ? `  ${JSON.stringify(extra)}` : ''}\n`);
};

function hosts(): void {
  t('drive api host', cloudHostAllowed('drive', 'www.googleapis.com', false));
  t('drive content host', cloudHostAllowed('drive', 'doc-0k-3c-docs.googleusercontent.com', false));
  t('drive refuses other google host', !cloudHostAllowed('drive', 'evil.googleapis.com', false));
  t('drive refuses dropbox', !cloudHostAllowed('drive', 'dl.dropboxusercontent.com', false));
  t('dropbox content host', cloudHostAllowed('dropbox', 'dl.dropboxusercontent.com', false));
  t('dropbox deep content host', cloudHostAllowed('dropbox', 'uc1a2b.dl.dropboxusercontent.com', false));
  t('dropbox www', cloudHostAllowed('dropbox', 'www.dropbox.com', false));
  t('dropbox lookalike refused', !cloudHostAllowed('dropbox', 'dropboxusercontent.com.evil.test', false));
  t('dropbox suffix trick refused', !cloudHostAllowed('dropbox', 'notdropbox.com', false));
  t('localhost refused without override', !cloudHostAllowed('dropbox', '127.0.0.1', false));
  t('localhost allowed with override', cloudHostAllowed('dropbox', '127.0.0.1', true));
  t('link goes anywhere', cloudHostAllowed('link', 'cdn.example.org', false));
  t('token host only googleapis', driveAuthHost('www.googleapis.com') && !driveAuthHost('x.googleusercontent.com'));
}

function picks(): void {
  const ok = parseDrivePicks([{ id: '1AbCdEfGhIjKlMn', name: 'Ep 1.mp4', mimeType: 'video/mp4', sizeBytes: 1234 }]);
  t('drive pick ok', ok.ok && ok.picks[0].url === driveFileUrl('1AbCdEfGhIjKlMn') && ok.picks[0].declaredBytes === 1234 && ok.picks[0].name === 'Ep 1.mp4', ok);
  t('drive url on api host', new URL(driveFileUrl('1AbCdEfGhIjKlMn')).hostname === 'www.googleapis.com');
  t('drive bad id', !parseDrivePicks([{ id: '../../etc/passwd' }]).ok);
  t('drive google doc refused', !parseDrivePicks([{ id: '1AbCdEfGhIjKlMn', mimeType: 'application/vnd.google-apps.document' }]).ok);
  t('drive folder refused', !parseDrivePicks([{ id: '1AbCdEfGhIjKlMn', mimeType: 'application/vnd.google-apps.folder' }]).ok);
  t('drive empty', !parseDrivePicks([]).ok && !parseDrivePicks('x').ok);
  t('drive too many', !parseDrivePicks(Array.from({ length: MAX_PICKS + 1 }, (_, i) => ({ id: `1AbCdEfGhIj${i}xx` }))).ok);
  t('drive name cleaned', parseDrivePicks([{ id: '1AbCdEfGhIjKlMn', name: 'a\u0000b' }]).ok);

  const direct = parseDropboxPicks([{ link: 'https://dl.dropboxusercontent.com/1/view/abc/Ep%201.mp4', name: 'Ep 1.mp4', bytes: 99 }], false);
  t('dropbox direct ok', direct.ok && direct.picks[0].url.startsWith('https://dl.dropboxusercontent.com/') && direct.picks[0].declaredBytes === 99, direct);
  const preview = parseDropboxPicks([{ link: 'https://www.dropbox.com/s/abc123/ep.mp4?dl=0', name: 'ep.mp4' }], false);
  t('dropbox preview becomes download', preview.ok && new URL(preview.picks[0].url).searchParams.get('dl') === '1', preview);
  t('dropbox other host refused', !parseDropboxPicks([{ link: 'https://evil.test/ep.mp4' }], false).ok);
  t('dropbox http refused', !parseDropboxPicks([{ link: 'http://dl.dropboxusercontent.com/x.mp4' }], false).ok);
  t('dropbox credentials refused', !parseDropboxPicks([{ link: 'https://a:b@dl.dropboxusercontent.com/x.mp4' }], false).ok);
  t('dropbox folder refused', !parseDropboxPicks([{ link: 'https://www.dropbox.com/sh/abc/def', isDir: true }], false).ok);
  t('dropbox local refused', !parseDropboxPicks([{ link: 'http://127.0.0.1:9000/x.mp4' }], false).ok);
  t('dropbox local with override', parseDropboxPicks([{ link: 'http://127.0.0.1:9000/x.mp4' }], true).ok);

  t('app id from client id', pickerAppId('123456789012-abcdef123.apps.googleusercontent.com') === '123456789012');
  t('no app id from odd client id', pickerAppId('check-client.apps.googleusercontent.com') === null && pickerAppId('') === null);
  t('token shape', looksLikeToken('ya29.a0AfB_byC-abcdefghijklmnop') && !looksLikeToken('short') && !looksLikeToken('has space in it and is long'));

  const link = cloudPolicy('link', 10, null, false);
  t('link policy unrestricted', !link.allowHost && !link.authFor);
  const box = cloudPolicy('dropbox', 10, null, false);
  t('dropbox policy keeps hosts, no token', Boolean(box.allowHost) && !box.authFor && !box.allowHost?.('evil.test'));
  const drive = cloudPolicy('drive', 10, 'ya29.token-value-here-123', false);
  t('drive policy token only to api host', drive.authFor?.('www.googleapis.com') === 'Bearer ya29.token-value-here-123' && drive.authFor?.('doc.googleusercontent.com') === null);
}

const fakeDns: LookupAll = async (host) => {
  if (/(googleapis\.com|googleusercontent\.com|dropboxusercontent\.com|dropbox\.com|evil\.test)$/.test(host)) return [{ address: '127.0.0.1', family: 4 }];
  throw new Error('no such host');
};

const testPolicy = (base: FetchPolicy): FetchPolicy => ({ ...base, lookup: fakeDns, blocked: (ip) => (ip === '127.0.0.1' ? null : 'blocked'), ports: 'any', answerTimeoutMs: 3000, idleTimeoutMs: 3000 });

async function network(): Promise<void> {
  const seen: Array<{ host: string; auth: string | undefined }> = [];
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(4096)]);
  const server = http.createServer((req, res) => {
    const host = String(req.headers.host).split(':')[0];
    seen.push({ host, auth: req.headers.authorization });
    const port = (server.address() as AddressInfo).port;
    if (req.url?.startsWith('/drive/')) { res.writeHead(302, { Location: `http://doc-1.googleusercontent.com:${port}/file` }); res.end(); return; }
    if (req.url === '/file') { res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': mp4.length }); res.end(mp4); return; }
    if (req.url === '/away') { res.writeHead(302, { Location: `http://evil.test:${port}/file` }); res.end(); return; }
    if (req.url === '/slow') { res.writeHead(200, { 'Content-Type': 'video/mp4' }); res.write(mp4); return; }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const file = path.join(os.tmpdir(), `cue-cloud-check-${process.pid}`);
  try {
    const drive = testPolicy(cloudPolicy('drive', 1e6, 'ya29.secret-token-value-123', false));
    const ac = new AbortController();
    const { res, url } = await openSafe(`http://www.googleapis.com:${port}/drive/v3/files/abc?alt=media`, drive, ac.signal);
    res.resume();
    t('drive followed to content host', url.hostname === 'doc-1.googleusercontent.com');
    t('token sent to api host', seen[0]?.host === 'www.googleapis.com' && seen[0]?.auth === 'Bearer ya29.secret-token-value-123', seen);
    t('token not sent after redirect', seen[1]?.host === 'doc-1.googleusercontent.com' && seen[1]?.auth === undefined, seen);

    const box = testPolicy(cloudPolicy('dropbox', 1e6, null, false));
    let code = '';
    try { await openSafe(`http://dl.dropboxusercontent.com:${port}/away`, box, ac.signal); } catch (e) { code = e instanceof ImportError ? e.code : 'other'; }
    t('dropbox redirect off dropbox refused', code === 'blocked', code);
    code = '';
    try { await openSafe(`http://evil.test:${port}/file`, box, ac.signal); } catch (e) { code = e instanceof ImportError ? e.code : 'other'; }
    t('dropbox start off dropbox refused', code === 'blocked', code);

    const cancel = new AbortController();
    const slow = await openSafe(`http://dl.dropboxusercontent.com:${port}/slow`, box, new AbortController().signal);
    const saving = saveBody(slow.res, file, box, () => undefined, cancel.signal);
    setTimeout(() => cancel.abort(), 100);
    code = '';
    try { await saving; } catch (e) { code = e instanceof ImportError ? e.code : 'other'; }
    t('cancel stops the download', code === 'cancelled', code);
    ac.abort();
  } finally {
    server.closeAllConnections();
    server.close();
    fs.rmSync(file, { force: true });
  }
}

async function main(): Promise<void> {
  hosts();
  picks();
  await network();
  process.stdout.write(`cloud-import: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

void main();
