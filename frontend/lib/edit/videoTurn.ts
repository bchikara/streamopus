/**
 * The curve the browser applies when it shows a video on the page, measured in the browser itself, per kind of picture.
 *
 * Why there is a curve at all (measured 2026-12-04, Chrome 158 on macOS, Chromium 156 on Linux): macOS Chrome shows an
 * HD H.264 or VP9 picture (both hardware-decoded by VideoToolbox, whose frames carry Apple's BT.709 transfer whatever
 * the file is tagged) through that transfer (gamma about 1.96) turned into sRGB, so a grey stored as 128 is shown as 139
 * and 8 as 4. It shows a VP8 WebM (decoded in software) as stored. Linux Chrome (and Chrome on Windows, which also
 * lacks Apple's transfer) shows the file's own values for all three. A canvas never gets the curve: drawImage and WebGL uploads read the file's values. So
 * the page cannot read the curve off a canvas, but WebGPU's importExternalTexture converts a video frame for display
 * through the same colour path the compositor uses (on macOS it read 139 for 128, exactly what the screen shows).
 *
 * Each tile's source is classed by its first bytes (kindOfSource: a WebM's codec id V_VP9 / V_VP8, else H.264 MP4),
 * and each kind is measured with its own bundled clip (public/media/video-turn-probe.mp4, -vp9.webm, -vp8.webm:
 * 1280x720, 32 grey bars; the WebMs tagged BT.601 as Chrome's recorder tags its own, which prefers VP9): measureVideoTurn reads each bar both ways from the same decoded frame (so
 * compression noise cancels) and keeps the pairs as the curve. When WebGPU is missing or refuses (Linux Chrome without
 * a GPU, as in CI), nothing can be measured; then macOS's curve is assumed for H.264 and VP9 on a Mac, none otherwise.
 */

export type TurnPoints = ReadonlyArray<readonly [number, number]>;
export interface VideoTurn { points: TurnPoints; source: 'measured' | 'assumed' }
/** What decides the curve: the picture's codec. Re-encoded takes and uploads are H.264 MP4; copy-mode takes stay WebM. */
export type TurnKind = 'h264' | 'vp9' | 'vp8';

/**
 * macOS Chrome's H.264 curve, measured (2026-11-23, Chrome 157, sRGB output) with a grey ramp video: file value -> shown,
 * 0..255. Above a quarter it is BT.709-to-sRGB within a level; near black darker than that maths (8 shown as 4).
 */
export const MAC_TURN: TurnPoints = [[0,0],[3,1],[8,4],[12,8],[16,14],[20,19],[24,26],[28,30],[31,35],[36,40],[40,45],[44,50],[48,54],[52,60],[56,64],[61,69],[64,73],[68,77],[72,82],[76,86],[80,91],[84,94],[88,99],[92,103],[95,107],[100,111],[104,115],[108,120],[112,123],[116,128],[120,131],[125,136],[128,139],[132,143],[136,147],[140,151],[144,155],[148,158],[153,163],[156,166],[160,169],[164,174],[168,177],[172,181],[176,185],[180,189],[184,192],[187,195],[192,199],[196,203],[200,207],[204,210],[208,214],[212,217],[217,221],[220,225],[224,228],[228,232],[232,235],[236,239],[240,242],[245,246],[248,249],[252,252],[255,255]];
export const NO_TURN: TurnPoints = [[0, 0], [255, 255]];

const PROBES: Record<TurnKind, string> = { h264: '/media/video-turn-probe.mp4', vp9: '/media/video-turn-probe-vp9.webm', vp8: '/media/video-turn-probe-vp8.webm' };
const BARS = 32;
const W = 1280;
const H = 720;

/** The curve from bar readings: `raw` the file's values (canvas), `shown` the display path's; within 2 levels = none. */
export function pointsFromSamples(raw: number[], shown: number[]): TurnPoints {
  if (raw.length !== shown.length || raw.length < 8) return NO_TURN;
  if (raw.every((r, i) => Math.abs(shown[i] - r) <= 2)) return NO_TURN;
  const pairs = raw.map((r, i) => [r, shown[i]] as const).sort((a, b) => a[0] - b[0]);
  const out: Array<readonly [number, number]> = [[0, 0]];
  for (const [r, s] of pairs) {
    const last = out[out.length - 1];
    if (r > last[0] && r < 255 && s >= last[1]) out.push([r, s]);
  }
  out.push([255, 255]);
  return out;
}

/** Without a measurement: macOS's curve for H.264 and VP9 on a Mac, none otherwise. */
function assumed(kind: TurnKind): VideoTurn {
  const nav = typeof navigator === 'undefined' ? null : (navigator as Navigator & { userAgentData?: { platform?: string } });
  const platform = nav ? nav.userAgentData?.platform ?? nav.platform ?? '' : '';
  return { points: kind !== 'vp8' && /mac/i.test(platform) ? MAC_TURN : NO_TURN, source: 'assumed' };
}

const current: Record<TurnKind, VideoTurn> = { h264: assumed('h264'), vp9: assumed('vp9'), vp8: assumed('vp8') };
const pending: Partial<Record<TurnKind, Promise<VideoTurn>>> = {};
const listeners = new Set<() => void>();
let version = 0;

function changed(): void {
  version++;
  listeners.forEach((fn) => fn());
}

/** This browser's curve for a kind of picture (H.264 when the kind is not known yet). */
export const videoTurn = (kind: TurnKind = 'h264'): VideoTurn => current[kind];
/** Changes whenever a measurement or a source's kind lands (for React's useSyncExternalStore). */
export const videoTurnVersion = (): number => version;
export function subscribeVideoTurn(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function settle(kind: TurnKind, next: VideoTurn): VideoTurn {
  current[kind] = next;
  // Read by the e2e specs, which take preview screenshots back to the file's values with the same curve.
  const ds = document.documentElement.dataset;
  const key = kind === 'h264' ? 'videoTurn' : kind === 'vp9' ? 'videoTurnVp9' : 'videoTurnVp8';
  ds[key] = JSON.stringify(next.points);
  ds[`${key}Source`] = next.source;
  changed();
  return next;
}

/** Measures a kind once per page (later calls share the first); never throws. */
export function measureVideoTurn(kind: TurnKind = 'h264'): Promise<VideoTurn> {
  if (typeof document === 'undefined') return Promise.resolve(current[kind]);
  const measured = (m: { raw: number[]; shown: number[] } | null): VideoTurn => settle(kind, m ? { points: pointsFromSamples(m.raw, m.shown), source: 'measured' } : assumed(kind));
  pending[kind] ??= readProbe(PROBES[kind]).then(measured, () => measured(null));
  return pending[kind];
}

const kinds = new Map<string, TurnKind>();
const kindPending = new Map<string, Promise<TurnKind>>();

/** The kind of a source already read by kindOfSource, or undefined. */
export const knownKind = (url: string): TurnKind | undefined => kinds.get(url);

/** The kind from a file's first bytes: a WebM (EBML magic 1A 45 DF A3) names its codec early (V_VP9, V_VP8); else H.264. */
export function kindOfBytes(b: Uint8Array): TurnKind {
  if (!(b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3)) return 'h264';
  const text = String.fromCharCode(...b);
  return text.includes('V_VP8') ? 'vp8' : 'vp9';
}

/** Reads a source's first 4 KB (kindOfBytes); an unreadable one is taken as H.264. */
export function kindOfSource(url: string): Promise<TurnKind> {
  const known = kinds.get(url);
  if (known) return Promise.resolve(known);
  let p = kindPending.get(url);
  if (!p) {
    const read = async (): Promise<TurnKind> => {
      const r = await fetch(url, { headers: { Range: 'bytes=0-4095' }, credentials: 'include' });
      return kindOfBytes(new Uint8Array((await r.arrayBuffer()).slice(0, 4096)));
    };
    p = read().catch((): TurnKind => 'h264').then((k) => { kinds.set(url, k); changed(); return k; });
    kindPending.set(url, p);
  }
  return p;
}

async function probeVideo(src: string): Promise<HTMLVideoElement> {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.setAttribute('aria-hidden', 'true');
  v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
  document.body.appendChild(v);
  await new Promise<void>((ok, no) => {
    v.addEventListener('loadeddata', () => ok(), { once: true });
    v.addEventListener('error', () => no(new Error('probe clip')), { once: true });
    v.src = src;
  });
  return v;
}

/** Each bar's middle on the canvas: the file's own values. */
function rawBars(v: HTMLVideoElement): number[] | null {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = 1;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(v, 0, H / 2, W, 1, 0, 0, W, 1);
  const d = ctx.getImageData(0, 0, W, 1).data;
  return Array.from({ length: BARS }, (_, i) => d[(i * (W / BARS) + W / BARS / 2) * 4 + 1]);
}

/** Reads a grey-bar clip both ways (canvas, display path); null when WebGPU cannot. */
export async function readProbe(src: string): Promise<{ raw: number[]; shown: number[] } | null> {
  const v = await probeVideo(src);
  try {
    const raw = rawBars(v);
    const shown = raw ? await shownBars(v) : null;
    return raw && shown ? { raw, shown } : null;
  } finally {
    v.removeAttribute('src');
    v.load();
    v.remove();
  }
}

/* The few WebGPU names used here (lib.dom has no WebGPU types). */
interface GpuBuffer { mapAsync(mode: number): Promise<void>; getMappedRange(): ArrayBuffer; destroy(): void }
interface GpuEncoder { beginRenderPass(d: unknown): { setPipeline(p: unknown): void; setBindGroup(i: number, g: unknown): void; draw(n: number): void; end(): void }; copyTextureToBuffer(a: unknown, b: unknown, size: number[]): void; finish(): unknown }
interface GpuDevice {
  createTexture(d: unknown): { createView(): unknown; destroy(): void };
  importExternalTexture(d: { source: HTMLVideoElement }): unknown;
  createShaderModule(d: { code: string }): unknown;
  createRenderPipeline(d: unknown): { getBindGroupLayout(i: number): unknown };
  createBindGroup(d: unknown): unknown;
  createSampler(): unknown;
  createBuffer(d: unknown): GpuBuffer;
  createCommandEncoder(): GpuEncoder;
  queue: { submit(c: unknown[]): void };
}
interface Gpu { requestAdapter(): Promise<{ requestDevice(): Promise<GpuDevice> } | null> }

/** Pixel i (of 64) samples bar i's middle through the display colour path. */
const SHADER = `
@group(0) @binding(0) var t: texture_external;
@group(0) @binding(1) var s: sampler;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var p = array(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(p[i], 0.0, 1.0);
}
@fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {
  return textureSampleBaseClampToEdge(t, s, vec2f((floor(p.x) + 0.5) / ${BARS}.0, 0.5));
}`;

/**
 * One device for the page's life, never destroy()ed or collected: in Chrome 158 on macOS destroying a device that
 * imported a video frame breaks every other video on the page ("PIPELINE_ERROR_DISCONNECTED: video decode error").
 */
let device: Promise<GpuDevice | null> | null = null;
function gpuDevice(): Promise<GpuDevice | null> {
  device ??= (async () => {
    const gpu = (navigator as Navigator & { gpu?: Gpu }).gpu;
    const adapter = gpu ? await gpu.requestAdapter() : null;
    return adapter ? adapter.requestDevice() : null;
  })();
  return device;
}

async function shownBars(v: HTMLVideoElement): Promise<number[] | null> {
  const dev = await gpuDevice();
  if (!dev) return null;
  // GPUTextureUsage RENDER_ATTACHMENT 16 | COPY_SRC 1; GPUBufferUsage MAP_READ 1 | COPY_DST 8; GPUMapMode.READ 1.
  const tex = dev.createTexture({ size: [64, 1], format: 'rgba8unorm', usage: 16 | 1 });
  const shader = dev.createShaderModule({ code: SHADER });
  const pipe = dev.createRenderPipeline({ layout: 'auto', vertex: { module: shader, entryPoint: 'vs' }, fragment: { module: shader, entryPoint: 'fs', targets: [{ format: 'rgba8unorm' }] } });
  const group = dev.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: dev.importExternalTexture({ source: v }) }, { binding: 1, resource: dev.createSampler() }] });
  const enc = dev.createCommandEncoder();
  const pass = enc.beginRenderPass({ colorAttachments: [{ view: tex.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
  pass.setPipeline(pipe);
  pass.setBindGroup(0, group);
  pass.draw(3);
  pass.end();
  const buf = dev.createBuffer({ size: 256, usage: 1 | 8 });
  enc.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: 256 }, [64, 1]);
  dev.queue.submit([enc.finish()]);
  await buf.mapAsync(1);
  const d = new Uint8Array(buf.getMappedRange().slice(0));
  buf.destroy();
  tex.destroy();
  return Array.from({ length: BARS }, (_, i) => d[i * 4 + 1]);
}
