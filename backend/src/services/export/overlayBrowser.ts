import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { chromium, type BrowserContext, type Request, type Route } from 'playwright-core';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { CancelledError } from './ffmpegRun';
import { Blocked, guardedFetch, type Fetched } from './netGuard';
import { downloadTo } from './storage';
import { TIME_SHIM } from './timeShim';

/**
 * The headless browser that draws an export's added layers (the frontend's
 * app/export-layer page with the editor's own components). One per export,
 * started only when the edit has something to draw, with its profile inside
 * the export's work folder, so a cancelled, finished or crashed export takes
 * the profile with it.
 *
 * The browser has no network of its own: it is pointed at a proxy that does
 * not exist, WebRTC may not use anything but that proxy, and every request it
 * makes is answered here (netGuard.ts): Cue's layer page from EXPORT_LAYER_URL,
 * Cue's own media from storage, video frames from the work folder, and
 * anything else only when it is https outside the private network.
 * WebSockets are refused. Web pages and widgets run on the export's own
 * clock (timeShim.ts).
 */

const execFileAsync = promisify(execFile);
/** Video frames decoded by the worker are served from this made-up origin. */
export const FRAMES_ORIGIN = 'https://frames.cue-export.invalid';
const ASSET_PATH = /^\/api\/setups\/assets\/([\w.-]+)$/;
const MAX_PAGE_BYTES = 60 * 1024 * 1024;
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', mp4: 'video/mp4', webm: 'video/webm', avif: 'image/avif' };

/** What a page could not load, by what it was: a web page or widget, or an image or video. */
export type LoadFailure = 'web' | 'media';

export const layerOrigin = (): string => new URL(env.EXPORT_LAYER_URL || env.FRONTEND_URL).origin;

/** Stops browser processes a previous worker left running on this export's profile. */
export async function killBrowserLeftovers(workDir: string): Promise<number> {
  const profile = path.join(workDir, 'browser');
  try {
    const { stdout } = await execFileAsync('ps', ['-axo', 'pid=,command=']);
    let killed = 0;
    for (const line of stdout.split('\n')) {
      const m = /^\s*(\d+)\s+(.*)$/.exec(line);
      if (!m || !m[2].includes(`--user-data-dir=${profile}`) || Number(m[1]) === process.pid) continue;
      try { process.kill(Number(m[1]), 'SIGKILL'); killed++; } catch { /* gone */ }
    }
    return killed;
  } catch {
    return 0;
  }
}

const mimeOf = (file: string) => MIME[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream';

export class OverlayBrowser {
  readonly failures = new Set<LoadFailure>();
  private readonly cache = new Map<string, Fetched>();
  private readonly assets = new Map<string, Promise<string>>();
  private closed = false;

  private constructor(readonly context: BrowserContext, private readonly workDir: string, private readonly signal: AbortSignal) {}

  /** Starts the browser. Throws a plain Error when no browser is installed (EXPORT_WORKER.md says how). */
  static async open(workDir: string, signal: AbortSignal): Promise<OverlayBrowser> {
    if (signal.aborted) throw new CancelledError();
    const profile = path.join(workDir, 'browser');
    fs.rmSync(profile, { recursive: true, force: true });
    const context = await chromium.launchPersistentContext(profile, {
      headless: true,
      ...(env.EXPORT_BROWSER_PATH ? { executablePath: env.EXPORT_BROWSER_PATH } : {}),
      args: [
        '--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=<-loopback>',
        '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--webrtc-ip-handling-policy=disable_non_proxied_udp',
        '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run', '--mute-audio',
        '--hide-scrollbars', '--force-color-profile=srgb',
      ],
      viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, ignoreHTTPSErrors: false, serviceWorkers: 'block', acceptDownloads: false,
      // One locale for every export, so a clock widget reads the same on every server.
      locale: 'en-US',
    });
    const browser = new OverlayBrowser(context, workDir, signal);
    await context.route('**/*', (route) => browser.answer(route));
    await context.routeWebSocket(/.*/, (ws) => { void ws.close({ code: 1008, reason: 'not allowed' }); });
    await context.addInitScript({ content: TIME_SHIM });
    const onAbort = () => { void browser.close(); };
    signal.addEventListener('abort', onAbort, { once: true });
    // A browser that crashed or was closed is never used again; the next chunk starts a new one.
    context.on('close', () => { browser.closed = true; signal.removeEventListener('abort', onAbort); });
    return browser;
  }

  get alive(): boolean { return !this.closed; }

  async close(): Promise<void> {
    const was = this.closed;
    this.closed = true;
    if (!was) await this.context.close().catch(() => undefined);
    fs.rmSync(path.join(this.workDir, 'browser'), { recursive: true, force: true });
  }

  /** Cue's own media file, copied from storage once per export. */
  private asset(file: string): Promise<string> {
    let ready = this.assets.get(file);
    if (!ready) {
      const local = path.join(this.workDir, `asset_${file}`);
      ready = downloadTo(`uploads/setup-assets/${file}`, local, this.signal).then(() => local);
      ready.catch(() => this.assets.delete(file));
      this.assets.set(file, ready);
    }
    return ready;
  }

  private note(req: Request, status: number): void {
    const type = req.resourceType();
    if (type === 'document' && req.frame() !== req.frame().page().mainFrame() && status >= 500) this.failures.add('web');
    if ((type === 'image' || type === 'media') && status >= 400) this.failures.add('media');
  }

  private async fromFile(route: Route, file: string): Promise<void> {
    await route.fulfill({ status: 200, path: file, contentType: mimeOf(file), headers: { 'access-control-allow-origin': '*' } });
  }

  private async answer(route: Route): Promise<void> {
    const req = route.request();
    try {
      const url = new URL(req.url());
      if (url.origin === FRAMES_ORIGIN) {
        const name = url.pathname.slice(1);
        if (!/^[\w.-]+$/.test(name)) return await route.abort('blockedbyclient');
        return await this.fromFile(route, path.join(this.workDir, name));
      }
      const asset = ASSET_PATH.exec(url.pathname);
      if (asset) {
        try { return await this.fromFile(route, await this.asset(asset[1])); } catch { this.note(req, 404); return await route.fulfill({ status: 404, body: '' }); }
      }
      const trusted = url.origin === layerOrigin();
      // The layer page has no business calling anything itself; only what it draws loads.
      if (!trusted && req.frame() === req.frame().page().mainFrame() && ['fetch', 'xhr', 'eventsource'].includes(req.resourceType())) return await route.abort('blockedbyclient');
      const cacheable = req.method() === 'GET' && (trusted || /^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(url.href));
      let got = cacheable ? this.cache.get(url.href) : undefined;
      if (!got) {
        got = await guardedFetch(url.href, {
          trusted, method: req.method(), body: req.postDataBuffer(), maxBytes: MAX_PAGE_BYTES, timeoutMs: env.EXPORT_OVERLAY_LOAD_MS, signal: this.signal,
          headers: { 'user-agent': req.headers()['user-agent'] ?? 'Mozilla/5.0', accept: req.headers().accept ?? '*/*', ...(req.headers()['content-type'] ? { 'content-type': req.headers()['content-type'] } : {}) },
        });
        if (cacheable && got.status === 200) this.cache.set(url.href, got);
      }
      this.note(req, got.status);
      return await route.fulfill({ status: got.status, headers: got.headers, body: got.body });
    } catch (error) {
      if (this.closed) return;
      this.note(req, 599);
      if (!(error instanceof Blocked)) logger.info('Export layer request failed', { url: req.url().slice(0, 120), error: (error as Error).message });
      await route.abort(error instanceof Blocked ? 'blockedbyclient' : 'failed').catch(() => undefined);
    }
  }
}
