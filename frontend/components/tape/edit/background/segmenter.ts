import { SEG_SIZE, level, steadyMask } from '@/lib/edit/background';
import { logger } from '@/lib/logger';
import { SELFIE_SEGMENTER, TASKS_VISION_VERSION, TASKS_VISION_WASM } from '@/lib/video/modelAssets';

/**
 * AI person segmentation in the editor preview: MediaPipe's selfie segmenter (Apache-2.0), the same model file,
 * library version and CPU (XNNPACK) inference the export runs in headless Chromium (backend
 * services/export/segmenter.ts), on the same input: the frame stretched to 256x256 and read back as raw values,
 * so the preview's masks match the export's (IoU measured in the export-background check notes).
 *
 * One segmenter for the editor, loaded the first time someone's background is removed. Masks are kept per file
 * and frame (`cache`, the last few seconds), so pausing, stepping back or playing the same stretch again does
 * not segment again, and each is steadied against the frame before it as the export does (steadyMask).
 * It runs on the main thread (tasks-vision's WASM loader does not start in a module worker); a 256x256 frame
 * takes about 5-10 ms. When frames take longer than BUDGET_MS the preview segments every other frame and says
 * so (`slow`); when the library or WebGL2 cannot start it shows the plain picture and says the export still
 * removes the background.
 */

/** Must equal the version the export loads from node_modules (checked by export-background.check.ts). */
export const VISION_VERSION = TASKS_VISION_VERSION;
/** Cue's own copies (lib/video/modelAssets.ts): nothing is fetched from a CDN. */
const WASM = TASKS_VISION_WASM;
const MODEL = SELFIE_SEGMENTER;
const BUDGET_MS = 14;
const CACHE_FRAMES = 240;

interface Segment { segment(image: ImageData): { confidenceMasks?: Array<{ getAsFloat32Array(): Float32Array }>; close(): void } }
export type SegmenterState = 'idle' | 'loading' | 'ready' | 'failed';

let state: SegmenterState = 'idle';
let seg: Segment | null = null;
let loading: Promise<boolean> | null = null;
let avgMs = 0;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

export const segmenterState = (): SegmenterState => state;
/** True while segmenting takes longer than the preview can afford every frame. */
export const segmenterSlow = (): boolean => avgMs > BUDGET_MS;
export function onSegmenter(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }

export function loadSegmenter(): Promise<boolean> {
  if (loading) return loading;
  state = 'loading';
  emit();
  loading = (async () => {
    try {
      const vision = await import('@mediapipe/tasks-vision');
      const files = await vision.FilesetResolver.forVisionTasks(WASM);
      seg = await vision.ImageSegmenter.createFromOptions(files, {
        baseOptions: { modelAssetPath: MODEL, delegate: 'CPU' },
        runningMode: 'IMAGE', outputCategoryMask: false, outputConfidenceMasks: true,
      }) as unknown as Segment;
      state = 'ready';
      return true;
    } catch (error) {
      logger.warn('Background segmenter did not start', { error: error instanceof Error ? error.message : String(error) });
      state = 'failed';
      return false;
    } finally { emit(); }
  })();
  return loading;
}

let scratch: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null = null;
function input(src: CanvasImageSource): ImageData | null {
  if (!scratch) {
    const canvas = document.createElement('canvas');
    canvas.width = SEG_SIZE;
    canvas.height = SEG_SIZE;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    scratch = { canvas, ctx };
  }
  scratch.ctx.drawImage(src, 0, 0, SEG_SIZE, SEG_SIZE);
  return scratch.ctx.getImageData(0, 0, SEG_SIZE, SEG_SIZE);
}

/** The model's levels for one frame (SEG_SIZE squared, 0..255), or null when the segmenter is not ready. */
function segmentNow(src: CanvasImageSource): Uint8Array | null {
  if (!seg) return null;
  const img = input(src);
  if (!img) return null;
  const t0 = performance.now();
  const r = seg.segment(img);
  const m = r.confidenceMasks?.[0]?.getAsFloat32Array();
  const out = new Uint8Array(SEG_SIZE * SEG_SIZE);
  if (m) for (let i = 0; i < out.length; i++) out[i] = level(m[i]);
  r.close();
  avgMs = avgMs ? avgMs * 0.9 + (performance.now() - t0) * 0.1 : performance.now() - t0;
  return m ? out : null;
}

interface FileMasks { frames: Map<number, Uint8Array>; last: number; lastMask: Uint8Array | null }
const cache = new Map<string, FileMasks>();

/**
 * The steadied mask for a file at a frame (`frame`: its time on a 30 fps grid). Segments when the frame is not
 * cached; when the preview is behind, reuses the nearest earlier mask (every other frame on a slow machine).
 */
export function maskAt(file: string, frame: number, src: CanvasImageSource): Uint8Array | null {
  let f = cache.get(file);
  if (!f) { f = { frames: new Map(), last: -10, lastMask: null }; cache.set(file, f); }
  const hit = f.frames.get(frame);
  if (hit) return hit;
  if (segmenterSlow() && f.lastMask && frame === f.last + 1) { f.last = frame; return f.lastMask; }
  const raw = segmentNow(src);
  if (!raw) return f.lastMask;
  // Steadied against the frame before, as the export does over a piece; after a jump it starts afresh.
  const prev = f.frames.get(frame - 1) ?? (frame - f.last >= 1 && frame - f.last <= 2 ? f.lastMask : null);
  const mask = steadyMask(prev, raw);
  f.frames.set(frame, mask);
  if (f.frames.size > CACHE_FRAMES) f.frames.delete(f.frames.keys().next().value as number);
  f.last = frame;
  f.lastMask = mask;
  return mask;
}
