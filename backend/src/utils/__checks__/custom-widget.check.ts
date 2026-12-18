// Run: npx tsx src/utils/__checks__/custom-widget.check.ts
// The custom HTML/CSS widget on the pack origin (utils/customWidgetPage.ts, docs/THEME_PACKS.md 5.2):
// the widget page allows inline code only, no network, no outside assets, frames, workers, forms or base,
// and is sandboxed; the host page runs only Cue's host script and frames only the widget page; both are
// served by the pack origin with the device-denying headers and never set a cookie; the page carries no
// token, id or HTML of anyone (the creator's code arrives over the bridge); the host relay lets `html`
// through only for a filling widget frame and caps its size.
import fs from 'fs';
import http from 'http';
import path from 'path';
import { CUSTOM_WIDGET_CSP, customHostCsp, customHostHtml, customWidgetHtml } from '../customWidgetPage';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => { if (!ok) failed++; process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`); };

function pure(): void {
  const c = CUSTOM_WIDGET_CSP;
  t('widget CSP: default none, no network', /default-src 'none'/.test(c) && /connect-src 'none'/.test(c) && /worker-src 'none'/.test(c));
  t('widget CSP: inline scripts only, no eval, no outside scripts', /script-src 'unsafe-inline';/.test(c) && !/unsafe-eval/.test(c) && !/script-src[^;]*(https?:|\*)/.test(c));
  t('widget CSP: assets only inline or data', c.includes('img-src data: blob:') && c.includes('font-src data:') && c.includes('media-src data: blob:') && !/https?:/.test(c));
  t('widget CSP: no frames, forms or base; sandboxed', /frame-src 'none'/.test(c) && /child-src 'none'/.test(c) && /form-action 'none'/.test(c) && /base-uri 'none'/.test(c) && /sandbox allow-scripts$/.test(c));
  const O = 'https://cuepack-usercontent.net';
  const host = customHostCsp(O, ['https://app.cue.live']);
  t('host CSP: Cue host script only, frames only the widget page', host.includes(`script-src ${O}/core/host/;`) && host.includes(`frame-src ${O}/cw;`) && /connect-src 'none'/.test(host) && host.includes('frame-ancestors https://app.cue.live'));
  t('host CSP: nobody may frame it when no app is configured', customHostCsp(O, []).includes("frame-ancestors 'none'"));
  const h = customHostHtml();
  t('host page: one sandboxed filling frame, only the host script', /<iframe id="pack" data-fill="1"[^>]*sandbox="allow-scripts"[^>]*src="\/cw">/.test(h) && (h.match(/<script/g) ?? []).length === 1 && h.includes('src="/core/host/host.js"'));
  const w = customWidgetHtml();
  t('widget page: no token, id or address in it', !/token|session|https?:\/\//i.test(w));
  t('widget page: takes HTML only from its parent, once', w.includes('e.source!==parent') && w.includes("d.t!=='html'") && w.includes('done=true'));
  const hostJs = fs.readFileSync(path.join(__dirname, '../../../pack-runtime/core/host/host.js'), 'utf8');
  t('host relay: html only into a filling frame, capped', hostJs.includes("d.t === 'html' && (!fill") && /MAX_HTML = 65536/.test(hostJs));
}

function get(port: number, p: string): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p }, (res) => {
      let body = '';
      res.on('data', (d: Buffer) => { body += d.toString(); });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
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
    const host = await get(port, '/ch');
    t('pack origin serves the widget host with its CSP', host.status === 200 && String(host.headers['content-security-policy']).includes('frame-src http://127.0.0.1:1/cw') && String(host.headers['permissions-policy']).includes('camera=()'));
    const page = await get(port, '/cw');
    t('pack origin serves the widget page with its CSP', page.status === 200 && page.headers['content-security-policy'] === CUSTOM_WIDGET_CSP && page.headers['x-content-type-options'] === 'nosniff');
    t('no cookie is set, nothing cached', !host.headers['set-cookie'] && !page.headers['set-cookie'] && page.headers['cache-control'] === 'no-store');
    t('a query adds nothing to the page', (await get(port, '/cw?html=%3Cscript%3Ealert(1)%3C/script%3E')).body === page.body);
  } finally {
    server.close();
  }
}

pure();
live().then(() => {
  process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nall passed\n');
  process.exit(failed ? 1 : 0);
}).catch((e: Error) => { process.stdout.write(`FAIL live origin  ${e.message}\n`); process.exit(1); });
