// Standalone check: imported show pack files, manifest, converter, scan and the pack origin's
// headers (docs/THEME_PACKS.md 3.3, 5.2, 6).
//
//   run (from backend/):  npx tsx src/utils/__checks__/pack-files.check.ts
//
// Asserts: files are typed by content and the extension must agree (a PNG named .js, code named .png,
// a fake font, an executable, a nested zip/gzip/tar and a source map are refused); SVG loses scripts,
// foreignObject, event attributes, javascript: and outside links, and a DOCTYPE/ENTITY is refused;
// the scan reports fetch, WebSocket, parent/top access, cookies, eval and outside URLs (warnings only);
// a .cuepack manifest and the owner's theme.json are read (top folder stripped, the audio slot, notes,
// scripts and skins dropped, /themes/<id>/ imports made relative, the stinger timing read, a newer
// format refused); PACK_CONTENT_ORIGIN must be its own site; every pack-origin answer carries the
// CSP (connect-src 'none', assets only from the pack path, sandbox allow-scripts, host frame-src
// limited to the pack path), the Permissions-Policy and nosniff, also on a refusal, and the shell's
// JSON cannot break out of its script block. Needs nothing running.

import http from 'http';
import { typePackFile, forbiddenContent } from '../packFiles';
import { cleanSvg } from '../svgClean';
import { scanCode } from '../packScan';
import { readManifest, rewriteSelfImports, stingerTiming } from '../packManifest';
import { packOriginProblem } from '../packOrigin';
import { PERMISSIONS_POLICY, hostCsp, jsonForHtml, packCsp, shellHtml } from '../packHeaders';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};
const b = (s: string) => Buffer.from(s, 'utf8');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
const typed = (p: string, d: Buffer) => typePackFile(p, d);

function typing(): void {
  t('a PNG named .png is a picture', typed('a.png', PNG).ok);
  t('a PNG named .js is refused', !typed('a.js', PNG).ok);
  t('code named .png is refused', !typed('a.png', b('export const x = 1;')).ok);
  t('JavaScript is code', typed('scenes/a.js', b('export function mount() {}')).ok);
  t('a woff2 without its signature is refused', !typed('f.woff2', b('not a font at all')).ok);
  t('a woff2 with its signature is a font', typed('f.woff2', Buffer.concat([b('wOF2'), Buffer.alloc(40)])).ok);
  t('a Windows program is refused whatever its name', !typed('a.png', Buffer.concat([b('MZ'), Buffer.alloc(100)])).ok);
  t('an ELF program is refused', forbiddenContent(Buffer.concat([Buffer.from([0x7f]), b('ELF'), Buffer.alloc(10)])) === 'a program');
  t('a zip inside the pack is refused', !typed('a.json', Buffer.concat([b('PK\u0003\u0004'), Buffer.alloc(40)])).ok);
  t('a gzip inside the pack is refused', !typed('a.css', Buffer.concat([Buffer.from([0x1f, 0x8b]), Buffer.alloc(40)])).ok);
  const tar = Buffer.alloc(600); tar.write('ustar', 257);
  t('a tar inside the pack is refused', !typed('a.js', tar).ok);
  t('a source map is refused', !typed('a.js.map', b('{}')).ok);
  t('an unknown kind is refused', !typed('run.sh', b('#!/bin/sh')).ok);
  t('broken JSON is refused', !typed('a.json', b('{nope')).ok);
  t('binary named .js is refused', !typed('a.js', Buffer.from([0x00, 0x01, 0x02, 0x03])).ok);
  const html = typed('skins/alert.html', b('<script>alert(1)</script>'));
  t('pack HTML is kept only as text/plain', html.ok && html.file.mime.startsWith('text/plain'));
}

function svg(): void {
  const dirty = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><foreignObject><div>x</div></foreignObject>'
    + '<a href="javascript:alert(3)"><rect width="10" height="10" onclick="x()" fill="url(https://evil.example/p#g)"/></a>'
    + '<image href="https://evil.example/x.png"/><use href="#ok"/><style>@import url(https://evil.example/a.css); rect{fill:url(https://evil.example/f)}</style><circle r="4" style="fill:url(#g)"/></svg>';
  const out = cleanSvg(dirty) ?? '';
  t('SVG keeps drawing', /<circle/.test(out) && /<use href="#ok"/.test(out));
  t('SVG loses scripts and foreignObject', !/script|foreignObject/i.test(out));
  t('SVG loses event attributes', !/onload|onclick/i.test(out));
  t('SVG loses outside references', !/evil\.example/.test(out) && !/javascript:/i.test(out), out.slice(0, 200));
  t('SVG keeps local url(#id)', /url\(#g\)/.test(out));
  t('SVG with a DOCTYPE or ENTITY is refused', cleanSvg('<!DOCTYPE svg [<!ENTITY a "aaaa">]><svg>&a;</svg>') === null);
  t('not an SVG is refused', cleanSvg('<html><body/></html>') === null);
  const typedSvg = typed('a.svg', b(dirty));
  t('an SVG file is stored cleaned', typedSvg.ok && !/script/i.test(typedSvg.file.data.toString()));
}

function scan(): void {
  const w = scanCode([{ path: 'scenes/a.js', text: [
    'const r = fetch("https://evil.example/x");', 'new WebSocket("wss://x");', 'parent.postMessage(1, "*")', 'document.cookie',
    'eval("1")', '// fetch("in a comment")', 'const svgNs = "http://www.w3.org/2000/svg";',
  ].join('\n') }, { path: 'css/a.css', text: '@import url(https://fonts.example/a.css);' }]);
  const what = w.map((x) => `${x.file}:${x.line}:${x.what}`);
  t('scan finds the network, once per file', what.includes('scenes/a.js:1:network') && !what.includes('scenes/a.js:2:network'));
  t('scan finds escapes', what.includes('scenes/a.js:3:escape'));
  t('scan finds eval', what.includes('scenes/a.js:5:eval'));
  t('scan skips comments and the SVG namespace', !what.some((x) => x.startsWith('scenes/a.js:6') || x.startsWith('scenes/a.js:7')));
  t('scan finds outside URLs in CSS', what.includes('css/a.css:1:external-url'));
}

const THEME = {
  id: 'a-way-out', name: 'Split 72', version: '1.0.0', accent: '#E8A23A', css: ['css/base.css'], tokens: { ink: '#15110D', paper: '#F2E6CC' },
  palettes: ['the-yard'], copy: { nowPlaying: 'A game' }, webcam: { x: 1412, y: 728, width: 428, height: 240 }, moments: ['BREAKOUT'],
  lowerThirds: [{ title: 'WE MADE IT', subtitle: 'x' }], ticker: ['hi'], legal: 'Fan-made.',
};

function manifest(): void {
  const files = [
    ['top/theme.json', JSON.stringify(THEME)], ['top/css/base.css', 'body{}'], ['top/DESIGN.md', '# notes'], ['top/scripts/build.mjs', 'import fs from "node:fs"'],
    ['top/skins/alert.html', '<b>'], ['top/scenes/journey.js', 'import { h } from "/core/runtime/core.js"; import w from "/themes/a-way-out/js/gl/world.js";'],
    ['top/scenes/gameplay.js', 'x'], ['top/scenes/audio.js', 'x'], ['top/scenes/stinger.js', '// full  1.20s\n// -> transition point 560 ms'],
    ['top/exports/stinger.webm', 'x'], ['top/exports/stinger-light.webm', 'x'], ['top/js/gl/world.js', 'x'],
  ].map(([path, s]) => ({ path, data: b(s) }));
  const r = readManifest(files);
  t('the owner\'s theme folder converts', r.ok, r.ok ? '' : r.message);
  if (!r.ok) return;
  t('slots map to Cue scenes', r.manifest.slots.startingSoon?.entry === 'scenes/journey.js' && r.manifest.slots.live?.overlay === true && !('audio' in r.manifest.slots));
  t('the audio slot, notes, scripts and skins are dropped', !r.files.has('scenes/audio.js') && !r.files.has('DESIGN.md') && !r.files.has('scripts/build.mjs') && !r.files.has('skins/alert.html') && r.dropped.length >= 4);
  t('the stinger becomes its WebM with the cut point', r.manifest.stinger?.file === 'exports/stinger.webm' && r.manifest.stinger.cutAt === 560 && r.manifest.stinger.ms === 1200);
  t('the light stinger export is dropped', !r.files.has('exports/stinger-light.webm'));
  t('/themes/<id>/ imports become relative', r.files.get('scenes/journey.js')?.toString().includes('"../js/gl/world.js"') === true);
  t('runtime imports stay on /core/runtime', r.files.get('scenes/journey.js')?.toString().includes('"/core/runtime/core.js"') === true);
  t('rewrite at the root is ./', rewriteSelfImports('a.js', '"/themes/x/b.js"', 'x') === '"./b.js"');
  t('stinger timing defaults', stingerTiming('nothing').cutAt === 500);
  const cue = readManifest([{ path: 'pack.json', data: b(JSON.stringify({ format: 1, id: 'mine', name: 'Mine', version: '1.0.0', slots: { brb: { entry: 'code/brb.js' } } })) }, { path: 'code/brb.js', data: b('x') }]);
  t('a .cuepack manifest is read', cue.ok && cue.manifest.contract === 'cue-widget-1' && cue.manifest.slots.brb?.entry === 'code/brb.js');
  const newer = readManifest([{ path: 'pack.json', data: b(JSON.stringify({ format: 2 })) }]);
  t('a newer pack format is refused plainly', !newer.ok && /newer Cue/.test(newer.message));
  const missing = readManifest([{ path: 'pack.json', data: b(JSON.stringify({ format: 1, id: 'x', name: 'X', version: '1.0.0', slots: { brb: 'code/none.js' } })) }]);
  t('a missing scene file is refused', !missing.ok);
  t('a bad id is refused', !readManifest([{ path: 'theme.json', data: b(JSON.stringify({ ...THEME, id: '../x' })) }]).ok);
  t('no manifest is refused', !readManifest([{ path: 'a.js', data: b('x') }]).ok);
}

function origin(): void {
  t('pack origin on the app\'s domain is refused', packOriginProblem('https://packs.cue.live', 'https://app.cue.live', true) !== null);
  t('pack origin on the app host is refused', packOriginProblem('http://localhost:5090', 'http://localhost:3000', false) !== null);
  t('pack origin over http in production is refused', packOriginProblem('http://cuepack-usercontent.net', 'https://app.cue.live', true) !== null);
  t('a separate domain is accepted', packOriginProblem('https://cuepack-usercontent.net', 'https://app.cue.live', true) === null);
  t('127.0.0.1 beside localhost is accepted in dev', packOriginProblem('http://127.0.0.1:5090', 'http://localhost:3000', false) === null);
  const key = 'a'.repeat(32), O = 'https://cuepack-usercontent.net';
  const csp = packCsp(O, key);
  t('pack CSP: default none, no network', /default-src 'none'/.test(csp) && /connect-src 'none'/.test(csp) && /worker-src 'none'/.test(csp) && /frame-src 'none'/.test(csp));
  t('pack CSP: scripts only from the pack path and the runtime', csp.includes(`script-src ${O}/p/${key}/ ${O}/core/runtime/ ${O}/vendor/gsap/;`) && !/unsafe-eval/.test(csp));
  t('pack CSP: assets only from the pack path', csp.includes(`img-src ${O}/p/${key}/ data: blob:`) && csp.includes(`font-src ${O}/p/${key}/ data:`) && csp.includes(`media-src ${O}/p/${key}/ blob:`));
  t('pack CSP: sandboxed, no forms, no base', /sandbox allow-scripts$/.test(csp) && /form-action 'none'/.test(csp) && /base-uri 'none'/.test(csp));
  const host = hostCsp(O, key, ['https://app.cue.live']);
  t('host CSP: frames only the pack path', host.includes(`frame-src ${O}/p/${key}/;`) && host.includes('frame-ancestors https://app.cue.live') && /connect-src 'none'/.test(host));
  t('Permissions-Policy denies devices', ['camera=()', 'microphone=()', 'display-capture=()', 'geolocation=()', 'usb=()', 'clipboard-read=()', 'fullscreen=()', 'payment=()'].every((f) => PERMISSIONS_POLICY.includes(f)));
  t('shell JSON cannot close its script block', !jsonForHtml({ a: '</script><script>alert(1)</script>' }).includes('</'));
  const shell = shellHtml({ format: 1, id: 'x', name: '</script>', version: '1.0.0', legal: '', contract: 'kazenomichi-1.1', accent: '#000', tokens: {}, palettes: [], copy: {}, webcam: null, chatSlot: null, moments: [], lowerThirds: [], ticker: [], css: [], options: {}, slots: { brb: { entry: 'scenes/brb.js', overlay: false } }, stinger: null, fallback: {} }, 'brb', `/p/${key}/`);
  t('shell loads the guard before GSAP and the pack', shell.indexOf('guard.js') < shell.indexOf('gsap.min.js') && shell.indexOf('gsap.min.js') < shell.indexOf('cue-boot.js') && (shell.match(/<\/script>/g) ?? []).length === 5);
}

function get(port: number, path: string, method = 'GET'): Promise<{ status: number; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method }, (res) => { res.resume(); resolve({ status: res.statusCode ?? 0, headers: res.headers }); });
    req.on('error', reject);
    req.end();
  });
}

async function live(): Promise<void> {
  process.env.JWT_SECRET ||= 'check-only'; process.env.JWT_REFRESH_SECRET ||= 'check-only'; process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/never' /* never backend/.env's dev database; port 1 refuses any stray connect */;
  const { createPackOrigin } = await import('../../services/packs/origin');
  const server = createPackOrigin('http://127.0.0.1:1').listen(0);
  const port = (server.address() as { port: number }).port;
  try {
    const rt = await get(port, '/core/runtime/guard.js');
    t('runtime files are served with a locked CSP', rt.status === 200 && /sandbox/.test(String(rt.headers['content-security-policy'])) && rt.headers['access-control-allow-origin'] === '*');
    const goneKey = await get(port, '/h/not-a-key/brb');
    t('an unknown key is gone (410) with the headers', goneKey.status === 410 && String(goneKey.headers['permissions-policy']).includes('camera=()') && goneKey.headers['x-content-type-options'] === 'nosniff');
    t('no cookie is ever set', !goneKey.headers['set-cookie'] && !rt.headers['set-cookie']);
    t('only GET and HEAD', (await get(port, '/core/runtime/guard.js', 'POST')).status === 405);
    t('nothing else is served', (await get(port, '/etc/passwd')).status === 404 && (await get(port, '/core/runtime/../../src/server.ts')).status === 404);
  } finally {
    server.close();
  }
}

typing(); svg(); scan(); manifest(); origin();
live().then(() => {
  process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nall passed\n');
  process.exit(failed ? 1 : 0);
}).catch((e: Error) => { process.stdout.write(`FAIL live origin  ${e.message}\n`); process.exit(1); });
