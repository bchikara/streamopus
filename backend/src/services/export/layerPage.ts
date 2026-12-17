import type { CDPSession, Frame, Page } from 'playwright-core';
import { env } from '../../config/env';
import { layerOrigin, type OverlayBrowser } from './overlayBrowser';

/**
 * One open layer page (frontend app/export-layer) and the steps to draw a
 * frame on it: hand it the overlays as they are on that frame, wait until
 * everything it shows has loaded, move web pages and custom widgets to their
 * own time (timeShim.ts), and take a transparent screenshot of the part of
 * the canvas the overlays can paint.
 */

export interface PageItem { id: string; run: number; tenths: number; clockMs: number; frameSrc?: string; live?: { liveMs: number }; /** Entry/exit animation clock (frontend MotionBox.tsx). */ anim?: { at: number; total: number } }
export interface Rect { x: number; y: number; w: number; h: number }
/** The caption at EDITED time `at`, `fadeMs` into the colour fade that follows its last change. */
export interface CaptionAt { at: number; fadeMs: number }
/** A drawn frame, and what it waited for and did not get. */
export interface Drawn { png: Buffer; late: string[] }

const CAPTURE_MS = 20_000;
const FRAME_STEP_MS = 5_000;

/** The page stopped answering a screenshot. */
export class CaptureHung extends Error {
  constructor() { super('The layer page stopped painting'); this.name = 'CaptureHung'; }
}

/**
 * A transparent PNG of `clip` on the page, in sRGB values (the browser runs with --force-color-profile=srgb,
 * overlayBrowser.ts): what the chunk's ffmpeg command lays over the people (export-layer-colour.check.ts).
 */
export async function capturePng(cdp: CDPSession, clip: Rect): Promise<Buffer> {
  let timer: NodeJS.Timeout | undefined;
  const hung = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), CAPTURE_MS); });
  const shot = await Promise.race([
    cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, captureBeyondViewport: false, clip: { x: clip.x, y: clip.y, width: clip.w, height: clip.h, scale: 1 } }),
    hung,
  ]);
  clearTimeout(timer);
  if (!shot) throw new CaptureHung();
  return Buffer.from(shot.data, 'base64');
}

type ExportGlobal = { __cueExport: { load: (p: unknown) => void; show: (items: unknown, caption: { at: number; fadeMs: number } | null) => void; pending: () => string[]; captionKeys: (from: number, count: number) => string[] } };
type ShimGlobal = { __cueTimeTo?: (ms: number) => number };
const raf2 = () => new Promise<void>((r) => { const g = globalThis as unknown as { requestAnimationFrame: (f: () => void) => void }; g.requestAnimationFrame(() => g.requestAnimationFrame(() => r())); });

export class LayerPage {
  /** Which overlay each frame belongs to (by its top-level iframe on the page). */
  private readonly owners = new WeakMap<Frame, string | null>();

  private constructor(private readonly page: Page, private readonly cdp: CDPSession) {}

  /** Opens the layer page at the export's size and gives it the overlays. */
  static async open(browser: OverlayBrowser, size: { w: number; h: number }, payload: unknown): Promise<LayerPage> {
    const page = await browser.context.newPage();
    await page.setViewportSize({ width: size.w, height: size.h });
    const cdp = await browser.context.newCDPSession(page);
    await cdp.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    await page.goto(`${layerOrigin()}/export-layer`, { waitUntil: 'load', timeout: 60_000 });
    await page.waitForFunction(() => Boolean((globalThis as unknown as Partial<ExportGlobal>).__cueExport), undefined, { timeout: 60_000 });
    await page.evaluate((p) => (globalThis as unknown as ExportGlobal).__cueExport.load(p), payload);
    return new LayerPage(page, cdp);
  }

  async close(): Promise<void> {
    await this.page.close().catch(() => undefined);
  }

  /** Clears the page for the next chunk (web pages and widgets are unmounted, so they start again when next shown). False when it cannot be reused. */
  async reset(): Promise<boolean> {
    try {
      await this.show([], null);
      return true;
    } catch {
      await this.close();
      return false;
    }
  }

  private async show(items: PageItem[], caption: CaptionAt | null): Promise<void> {
    const list = items.map(({ live: _live, ...rest }) => rest);
    await this.page.evaluate(([l, c]) => (globalThis as unknown as ExportGlobal).__cueExport.show(l, c), [list, caption] as const);
  }

  /** What the caption looks like on each of `count` frames from `from` (the page's own caption engine). */
  captionKeys(from: number, count: number): Promise<string[]> {
    return this.page.evaluate(([f, n]) => (globalThis as unknown as ExportGlobal).__cueExport.captionKeys(f, n), [from, count] as const);
  }

  /** Waits until nothing is loading, or the time allowed has passed; returns what was still loading then. */
  private async settle(): Promise<string[]> {
    const end = Date.now() + env.EXPORT_OVERLAY_LOAD_MS;
    await this.page.evaluate(raf2);
    for (let waited = false; ; waited = true) {
      const left = await this.page.evaluate(() => (globalThis as unknown as ExportGlobal).__cueExport.pending());
      if (left.length === 0 || Date.now() > end) {
        // Something arrived late (a font): let the page lay out again (a caption measures its fit) before the capture.
        if (waited) await this.page.evaluate(raf2);
        return left;
      }
      await new Promise<void>((r) => { setTimeout(r, 25); });
    }
  }

  /** The overlay a frame of the page belongs to: the item its top-level iframe sits in. */
  private async ownerOf(frame: Frame): Promise<string | null> {
    if (this.owners.has(frame)) return this.owners.get(frame) ?? null;
    let top = frame;
    while (top.parentFrame() && top.parentFrame() !== this.page.mainFrame()) top = top.parentFrame() as Frame;
    let owner: string | null = null;
    try {
      const el = await top.frameElement();
      owner = await el.evaluate((node) => (node as unknown as { closest: (s: string) => { getAttribute: (a: string) => string | null } | null }).closest('[data-export-item]')?.getAttribute('data-export-item') ?? null);
    } catch { owner = null; }
    this.owners.set(frame, owner);
    return owner;
  }

  /** Moves every frame of a web page or widget to the time since its overlay appeared. */
  private async runLive(items: PageItem[]): Promise<void> {
    const want = new Map(items.filter((i) => i.live).map((i) => [i.id, (i.live as { liveMs: number }).liveMs]));
    if (want.size === 0) return;
    for (const frame of this.page.frames()) {
      if (frame === this.page.mainFrame() || frame.isDetached()) continue;
      const owner = await this.ownerOf(frame);
      const target = owner ? want.get(owner) : undefined;
      if (target === undefined) continue;
      const moved = frame.evaluate((ms) => (globalThis as unknown as ShimGlobal).__cueTimeTo?.(ms), target).catch(() => undefined);
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([moved, new Promise<void>((r) => { timer = setTimeout(r, FRAME_STEP_MS); })]);
      clearTimeout(timer);
    }
    await this.page.evaluate(raf2);
  }

  /** Draws one frame: the items as given, web pages and widgets moved to their own time, and the caption as it is then. */
  async draw(items: PageItem[], clip: Rect, caption: CaptionAt | null = null): Promise<Drawn> {
    await this.show(items, caption);
    const late = await this.settle();
    await this.runLive(items);
    return { png: await capturePng(this.cdp, clip), late };
  }
}
