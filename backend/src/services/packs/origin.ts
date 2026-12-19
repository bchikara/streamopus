import express, { type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { IMPORT_SLOTS, type ImportSlot } from '../../utils/packManifest';
import { baseHeaders, hostCsp, hostHtml, packCsp, RUNTIME_CSP, shellHtml } from '../../utils/packHeaders';
import { CUSTOM_WIDGET_CSP, customHostCsp, customHostHtml, customWidgetHtml } from '../../utils/customWidgetPage';
import { resolveKey, readBlob } from './packStore';
import { blobKey } from './importPack';

/**
 * The pack origin (PACK_CONTENT_ORIGIN, docs/THEME_PACKS.md 5.2): the only
 * place imported pack files are served from, on a site of its own. GET and
 * HEAD only, no cookies read or set, every answer with the pack CSP or the
 * host CSP, Permissions-Policy denying every device, nosniff and no referrer.
 * - `/core/runtime/*`, `/core/host/*`, `/vendor/gsap/*`: Cue's runtime shim
 *   and GSAP (backend/pack-runtime), the same for every pack;
 * - `/h/<key>/<slot>`: the host page (the app frames this);
 * - `/p/<key>/_cue/<slot>`: the pack's scene page;
 * - `/p/<key>/<file>`: the pack's own files. HTML is served as text/plain;
 * - `/ch` and `/cw`: the custom HTML widget's host and page (utils/customWidgetPage.ts),
 *   the same for everyone: the creator's code arrives over the bridge, never in a URL.
 * Unknown, pending, turned-off, removed or blocked keys answer 410.
 */

const RUNTIME_DIR = path.join(__dirname, '../../../pack-runtime');
const RUNTIME_TYPES: Record<string, string> = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

function loadRuntime(): Map<string, { body: Buffer; type: string }> {
  const out = new Map<string, { body: Buffer; type: string }>();
  for (const dir of ['core/runtime', 'core/host', 'vendor/gsap']) {
    const abs = path.join(RUNTIME_DIR, dir);
    if (!fs.existsSync(abs)) continue;
    for (const f of fs.readdirSync(abs)) {
      const type = RUNTIME_TYPES[path.extname(f)];
      if (type) out.set(`/${dir}/${f}`, { body: fs.readFileSync(path.join(abs, f)), type });
    }
  }
  return out;
}

/** Origins allowed to frame the host page: the app and any extra renderer address. */
export function frameAncestors(): string[] {
  const list = [env.FRONTEND_URL, ...env.PACK_FRAME_ANCESTORS.split(/\s+/)].map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
  return [...new Set(list.filter((s) => { try { return new URL(s).origin === s; } catch { return false; } }))];
}

const gone = (res: Response) => { res.status(410).type('text/plain').send('Gone'); };
const isSlot = (s: string): s is ImportSlot => (IMPORT_SLOTS as readonly string[]).includes(s);

async function servePackFile(res: Response, origin: string, key: string, rest: string): Promise<void> {
  const served = await resolveKey(key);
  if (!served) { gone(res); return; }
  res.set('Content-Security-Policy', packCsp(origin, key));
  const scene = /^_cue\/([\w-]+)$/.exec(rest);
  if (scene) {
    const slot = scene[1];
    if (!isSlot(slot) || !served.version.manifest.slots[slot]) { res.status(404).end(); return; }
    res.set('Cache-Control', 'no-store').type('text/html; charset=utf-8').send(shellHtml(served.version.manifest, slot, `/p/${key}/`));
    return;
  }
  const file = served.files.get(rest);
  if (!file) { res.status(404).end(); return; }
  const body = await readBlob(blobKey(String(served.version.workspaceId), file.sha256));
  if (!body) { res.status(404).end(); return; }
  res.set('Cache-Control', 'private, max-age=60').set('Content-Type', file.mime).send(body);
}

export function createPackOrigin(origin: string = env.PACK_CONTENT_ORIGIN): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');
  const runtime = loadRuntime();
  app.use((req, res, next) => {
    res.set(baseHeaders());
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.status(405).set('Allow', 'GET, HEAD').end(); return; }
    next();
  });
  app.get(/^\/(core\/runtime|core\/host|vendor\/gsap)\/[\w.-]+$/, (req, res) => {
    const f = runtime.get(req.path);
    if (!f) { res.status(404).end(); return; }
    res.set('Content-Security-Policy', RUNTIME_CSP).set('Cache-Control', 'public, max-age=300').type(f.type).send(f.body);
  });
  app.get('/ch', (_req, res) => {
    res.set('Content-Security-Policy', customHostCsp(origin, frameAncestors())).set('Cache-Control', 'no-store').type('text/html; charset=utf-8').send(customHostHtml());
  });
  app.get('/cw', (_req, res) => {
    res.set('Content-Security-Policy', CUSTOM_WIDGET_CSP).set('Cache-Control', 'no-store').type('text/html; charset=utf-8').send(customWidgetHtml());
  });
  app.get('/h/:key/:slot', async (req, res) => {
    const key = String(req.params.key), slot = String(req.params.slot);
    const served = await resolveKey(key);
    if (!served) { gone(res); return; }
    if (!isSlot(slot) || !served.version.manifest.slots[slot]) { res.status(404).end(); return; }
    res.set('Content-Security-Policy', hostCsp(origin, key, frameAncestors())).set('Cache-Control', 'no-store').type('text/html; charset=utf-8').send(hostHtml(key, slot));
  });
  app.get(/^\/p\/([0-9a-f]{32})\/(.+)$/, (req, res) => {
    const m = /^\/p\/([0-9a-f]{32})\/(.+)$/.exec(req.path);
    servePackFile(res, origin, m?.[1] ?? '', m?.[2] ?? '').catch((e: Error) => { logger.warn('Pack file not served', { error: e.message }); if (!res.headersSent) res.status(500).end(); });
  });
  app.use((_req, res) => { res.status(404).type('text/plain').send('Not found'); });
  return app;
}

/** Dev and single-host runs: the API process also serves the pack origin on PACK_CONTENT_PORT. */
export function startPackOrigin(port = env.PACK_CONTENT_PORT): void {
  if (!port || !env.PACK_CONTENT_ORIGIN) return;
  createPackOrigin().listen(port, '127.0.0.1', () => logger.info(`Pack origin on ${env.PACK_CONTENT_ORIGIN} (port ${port})`));
}
