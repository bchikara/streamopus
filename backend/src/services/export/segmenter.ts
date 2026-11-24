import fs from 'fs';
import path from 'path';
import { chromium, type Browser, type Page, type Route } from 'playwright-core';
import { env } from '../../config/env';
import { SEG_SIZE } from '../../utils/background';
import { CancelledError } from './ffmpegRun';

/**
 * AI person segmentation for the export (utils/background.ts): MediaPipe's selfie segmenter in headless
 * Chromium, the same model file, library and CPU (XNNPACK) inference the editor preview runs
 * (frontend components/tape/edit/background/segmenter.ts), so both get the same confidence for the same frame.
 * Node has no supported way to run tasks-vision (it needs WebGL2 and the browser's WASM loader), and the
 * export already ships Chromium for added layers (docs/editor/EXPORT_WORKER.md).
 *
 * The page has no network: every request goes to a made-up origin answered here (the library, its WASM,
 * the model, and the frames, which travel as binary bodies both ways rather than through evaluate's JSON).
 */

const ORIGIN = 'https://segment.cue-export.invalid';
const MODEL = path.resolve(__dirname, '../../../assets/segmentation/selfie_segmenter.tflite');
const FRAME_BYTES = SEG_SIZE * SEG_SIZE * 4;
/** Frames sent to the page at once. */
export const SEG_BATCH = 16;

/** tasks-vision's folder: in the backend's own node_modules or, in this repo, the workspace's. */
function visionDir(): string {
  return path.dirname(require.resolve('@mediapipe/tasks-vision', { paths: [path.resolve(__dirname, '../../..'), process.cwd()] }));
}

/** Runs in the page: loads the segmenter, then turns RGBA frames into mask levels (background.ts `level`). */
const PAGE_SCRIPT = `
window.__ready = (async () => {
  const v = await import('${ORIGIN}/vision.mjs');
  const files = await v.FilesetResolver.forVisionTasks('${ORIGIN}/wasm');
  const seg = await v.ImageSegmenter.createFromOptions(files, {
    baseOptions: { modelAssetPath: '${ORIGIN}/model.tflite', delegate: 'CPU' },
    runningMode: 'IMAGE', outputCategoryMask: false, outputConfidenceMasks: true,
  });
  const N = ${SEG_SIZE};
  window.__seg = async (id, n) => {
    const input = new Uint8ClampedArray(await (await fetch('${ORIGIN}/in/' + id)).arrayBuffer());
    const out = new Uint8Array(n * N * N);
    for (let f = 0; f < n; f++) {
      const r = seg.segment(new ImageData(input.subarray(f * N * N * 4, (f + 1) * N * N * 4), N, N));
      const m = r.confidenceMasks[0].getAsFloat32Array();
      for (let i = 0; i < m.length; i++) out[f * N * N + i] = Math.round(Math.min(1, Math.max(0, m[i])) * 255);
      r.close();
    }
    await fetch('${ORIGIN}/out/' + id, { method: 'POST', body: out });
  };
})();
`;

export class Segmenter {
  private readonly inbox = new Map<string, Buffer>();
  private readonly outbox = new Map<string, Buffer>();
  private next = 0;

  private constructor(private readonly browser: Browser, private readonly page: Page) {}

  /** Starts the browser and loads the model. Throws a plain Error when no browser is installed. */
  static async open(signal: AbortSignal): Promise<Segmenter> {
    if (signal.aborted) throw new CancelledError();
    const browser = await chromium.launch({
      headless: true,
      ...(env.EXPORT_BROWSER_PATH ? { executablePath: env.EXPORT_BROWSER_PATH } : {}),
      args: ['--proxy-server=http://127.0.0.1:9', '--disable-background-networking', '--disable-component-update', '--no-first-run', '--mute-audio'],
    });
    const page = await browser.newPage();
    const s = new Segmenter(browser, page);
    await page.route('**/*', (route) => s.answer(route));
    const onAbort = () => { void s.close(); };
    signal.addEventListener('abort', onAbort, { once: true });
    browser.on('disconnected', () => signal.removeEventListener('abort', onAbort));
    await page.goto(`${ORIGIN}/`);
    await page.addScriptTag({ content: PAGE_SCRIPT });
    await page.evaluate('window.__ready');
    return s;
  }

  private async answer(route: Route): Promise<void> {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) return route.abort('blockedbyclient');
    const p = url.pathname;
    if (p === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>segment</title>' });
    if (p === '/model.tflite') return route.fulfill({ path: MODEL, contentType: 'application/octet-stream' });
    if (p === '/vision.mjs') return route.fulfill({ path: path.join(visionDir(), 'vision_bundle.mjs'), contentType: 'text/javascript' });
    const wasm = /^\/wasm\/(vision_wasm_(?:nosimd_)?internal\.(?:js|wasm))$/.exec(p);
    if (wasm) return route.fulfill({ path: path.join(visionDir(), 'wasm', wasm[1]), contentType: wasm[1].endsWith('.wasm') ? 'application/wasm' : 'text/javascript' });
    const io = /^\/(in|out)\/(\w+)$/.exec(p);
    if (io?.[1] === 'in' && this.inbox.has(io[2])) {
      const body = this.inbox.get(io[2]) as Buffer;
      this.inbox.delete(io[2]);
      return route.fulfill({ body, contentType: 'application/octet-stream' });
    }
    if (io?.[1] === 'out') {
      this.outbox.set(io[2], route.request().postDataBuffer() ?? Buffer.alloc(0));
      return route.fulfill({ status: 204, body: '' });
    }
    return route.fulfill({ status: 404, body: '' });
  }

  /** Mask levels (SEG_SIZE squared bytes per frame) for `frames` RGBA frames of SEG_SIZE squared. */
  async segment(rgba: Buffer): Promise<Buffer> {
    const n = Math.floor(rgba.length / FRAME_BYTES);
    if (n === 0) return Buffer.alloc(0);
    const id = `b${this.next++}`;
    this.inbox.set(id, rgba.subarray(0, n * FRAME_BYTES));
    await this.page.evaluate(([i, count]) => (globalThis as unknown as { __seg: (id: string, n: number) => Promise<void> }).__seg(i as string, count as number), [id, n]);
    const out = this.outbox.get(id);
    this.outbox.delete(id);
    if (!out || out.length !== n * SEG_SIZE * SEG_SIZE) throw new Error('The segmenter returned no mask');
    return out;
  }

  async close(): Promise<void> {
    await this.browser.close().catch(() => undefined);
  }
}

/** True when the model and the library are where the segmenter loads them from (the check and the worker say so early). */
export function segmenterReady(): boolean {
  try { return fs.existsSync(MODEL) && fs.existsSync(path.join(visionDir(), 'wasm', 'vision_wasm_internal.wasm')); } catch { return false; }
}
