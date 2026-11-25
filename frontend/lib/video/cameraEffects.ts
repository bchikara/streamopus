import type { ChromaSettings, VideoEffect } from '@/types/media';

/**
 * The camera effect a person picked (blur, an image behind them, green screen
 * or nothing), the browser support it needs, and the small decisions around it.
 * Pure (no DOM at import), so lib/video/__checks__/camera-effects.check.mjs runs it in node.
 * The live pipeline that applies it is lib/video/CameraEffectController.ts.
 */

export type BackgroundEffect =
  | { type: 'none' }
  | { type: 'blur'; radius?: number }
  | { type: 'virtual'; imageUrl: string }
  | { type: 'chroma'; chroma?: ChromaSettings };

export type BlurStrength = 'light' | 'strong';

/** Blur radius per strength (LiveKit's default is 10). Older saved radii snap to the nearer one. */
export const BLUR_RADIUS: Readonly<Record<BlurStrength, number>> = { light: 10, strong: 24 };
const STRONG_FROM_RADIUS = 14;

export function blurStrengthOf(radius: number): BlurStrength {
  return radius >= STRONG_FROM_RADIUS ? 'strong' : 'light';
}

export const NO_EFFECT: BackgroundEffect = { type: 'none' };

/** The saved (UI) shape to what the camera pipeline applies. */
export function toBackgroundEffect(saved: VideoEffect | null | undefined): BackgroundEffect {
  if (!saved) return NO_EFFECT;
  if (saved.type === 'blur') {
    const radius = Number(saved.value);
    if (!Number.isFinite(radius) || radius <= 0) return NO_EFFECT;
    return { type: 'blur', radius: BLUR_RADIUS[blurStrengthOf(radius)] };
  }
  if (saved.type === 'background') return saved.value ? { type: 'virtual', imageUrl: saved.value } : NO_EFFECT;
  if (saved.type === 'chroma') return { type: 'chroma', chroma: saved.chroma };
  return NO_EFFECT;
}

export type EffectFamily = 'none' | 'ai' | 'chroma';

/** Blur and image share one segmentation processor (switching between them keeps the same track); green screen is its own. */
export function effectFamily(effect: BackgroundEffect): EffectFamily {
  if (effect.type === 'none') return 'none';
  return effect.type === 'chroma' ? 'chroma' : 'ai';
}

export function sameEffect(a: BackgroundEffect, b: BackgroundEffect): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

const isUnit = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

function parseChroma(raw: unknown): ChromaSettings | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const c = raw as Record<string, unknown>;
  const out: ChromaSettings = {};
  if (Array.isArray(c.keyColor) && c.keyColor.length === 3 && c.keyColor.every(isUnit)) out.keyColor = [c.keyColor[0], c.keyColor[1], c.keyColor[2]];
  if (isUnit(c.similarity)) out.similarity = c.similarity;
  if (isUnit(c.smoothness)) out.smoothness = c.smoothness;
  if (isUnit(c.spill)) out.spill = c.spill;
  if (typeof c.backgroundUrl === 'string' || c.backgroundUrl === null) out.backgroundUrl = c.backgroundUrl;
  return out;
}

/**
 * A remembered effect read back from this device's storage. Anything damaged or
 * from an old shape is dropped (null = no effect), never thrown: a bad saved
 * value must not stop the camera from opening.
 */
export function parseSavedEffect(raw: unknown): VideoEffect | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Record<string, unknown>;
  if (e.type === 'blur') {
    const radius = Number(e.value);
    return Number.isFinite(radius) && radius > 0 ? { type: 'blur', value: String(BLUR_RADIUS[blurStrengthOf(radius)]) } : null;
  }
  if (e.type === 'background') {
    // A blob: URL from an upload that failed dies with the tab, so it is not kept.
    return typeof e.value === 'string' && e.value && !e.value.startsWith('blob:') ? { type: 'background', value: e.value } : null;
  }
  if (e.type === 'chroma') return { type: 'chroma', value: null, chroma: parseChroma(e.chroma) ?? {} };
  return null;
}

/** What this browser offers the effects pipeline. Booleans, so the decision below is testable without a browser. */
export interface BrowserCaps {
  mediaStreamTrackProcessor: boolean;
  mediaStreamTrackGenerator: boolean;
  offscreenCanvas: boolean;
  videoFrame: boolean;
  createImageBitmap: boolean;
  webgl2: boolean;
  webgl: boolean;
  canvasCaptureStream: boolean;
}

export interface EffectSupport {
  /** Blur and images: 'modern' = insertable streams (Chrome, Edge); 'canvas' = drawn through a canvas (Safari, Firefox); 'none'. */
  ai: 'modern' | 'canvas' | 'none';
  /** Green screen needs WebGL and a canvas that can become a camera track. */
  chroma: boolean;
  /** One calm line when something is hidden, else null. */
  note: string | null;
}

export function decideEffectSupport(caps: BrowserCaps): EffectSupport {
  const segmentation = caps.offscreenCanvas && caps.videoFrame && caps.createImageBitmap && caps.webgl2;
  let ai: EffectSupport['ai'] = 'none';
  if (segmentation && caps.mediaStreamTrackProcessor && caps.mediaStreamTrackGenerator) ai = 'modern';
  else if (segmentation && caps.canvasCaptureStream) ai = 'canvas';
  const chroma = caps.webgl && caps.canvasCaptureStream;
  let note: string | null = null;
  if (ai === 'none' && !chroma) note = 'This browser cannot add background effects. Your camera works as normal; Chrome, Edge or a recent Safari can.';
  else if (ai === 'none') note = 'Blur and background images need a newer browser. Green screen still works here.';
  return { ai, chroma, note };
}

/** An effect this browser cannot run becomes no effect, so the camera always opens. */
export function clampToSupport(effect: BackgroundEffect, support: EffectSupport): BackgroundEffect {
  const family = effectFamily(effect);
  if (family === 'ai' && support.ai === 'none') return NO_EFFECT;
  if (family === 'chroma' && !support.chroma) return NO_EFFECT;
  return effect;
}

/** Feature-detect in the browser; everything false on the server. */
export function probeBrowserCaps(): BrowserCaps {
  const none: BrowserCaps = {
    mediaStreamTrackProcessor: false, mediaStreamTrackGenerator: false, offscreenCanvas: false, videoFrame: false,
    createImageBitmap: false, webgl2: false, webgl: false, canvasCaptureStream: false,
  };
  if (typeof window === 'undefined' || typeof document === 'undefined') return none;
  const g = globalThis as Record<string, unknown>;
  let webgl2 = false;
  let webgl = false;
  try {
    webgl2 = !!document.createElement('canvas').getContext('webgl2');
    webgl = webgl2 || !!document.createElement('canvas').getContext('webgl');
  } catch {
    // A blocked GPU reports as no WebGL, which hides the options instead of failing later.
  }
  return {
    mediaStreamTrackProcessor: typeof g.MediaStreamTrackProcessor !== 'undefined',
    mediaStreamTrackGenerator: typeof g.MediaStreamTrackGenerator !== 'undefined',
    offscreenCanvas: typeof g.OffscreenCanvas !== 'undefined',
    videoFrame: typeof g.VideoFrame !== 'undefined',
    createImageBitmap: typeof g.createImageBitmap !== 'undefined',
    webgl2,
    webgl,
    canvasCaptureStream: typeof HTMLCanvasElement !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype,
  };
}

let cachedSupport: EffectSupport | null = null;
export function browserEffectSupport(): EffectSupport {
  if (typeof window === 'undefined') return decideEffectSupport(probeBrowserCaps());
  cachedSupport ??= decideEffectSupport(probeBrowserCaps());
  return cachedSupport;
}

/**
 * Low-power step: segmentation that keeps missing the frame budget (frames are
 * being dropped) moves to the smaller landscape model, a lower segmentation
 * resolution (256x144 instead of 256x256). One way only: it never steps back up
 * mid-call, which would swap the track again.
 */
export type PowerLevel = 'full' | 'low';
/** A 30 fps camera leaves 33 ms a frame; past this the pipeline is falling behind. */
export const FRAME_BUDGET_MS = 28;
/** Frames per judgement (about two seconds at 30 fps). */
export const POWER_WINDOW_FRAMES = 60;
/** Share of a window over budget that counts as dropping frames. */
const SLOW_SHARE = 0.5;

export function nextPowerLevel(level: PowerLevel, frameMs: readonly number[]): PowerLevel {
  if (level === 'low' || frameMs.length < POWER_WINDOW_FRAMES) return level;
  const slow = frameMs.filter((ms) => ms > FRAME_BUDGET_MS).length;
  return slow / frameMs.length >= SLOW_SHARE ? 'low' : 'full';
}

const MODEL_BASE = 'https://storage.googleapis.com/mediapipe-models/image_segmenter';
export function segmenterModelFor(level: PowerLevel): string {
  return level === 'low'
    ? `${MODEL_BASE}/selfie_segmenter_landscape/float16/latest/selfie_segmenter_landscape.tflite`
    : `${MODEL_BASE}/selfie_segmenter/float16/latest/selfie_segmenter.tflite`;
}

/**
 * Which camera picture goes into the local recording. Default: what people saw
 * (the processed track). "Record my original camera" keeps the clean feed for
 * editors, when there is a live one; otherwise the processed one, never nothing.
 */
export function pickRecordedCameraTrack<T extends { readyState: string }>(processed: T | undefined, original: T | undefined | null, recordOriginal: boolean): T | undefined {
  if (recordOriginal && original && original.readyState === 'live') return original;
  return processed;
}

export const RECORD_ORIGINAL_KEY = 'cue:record-original-camera';

export function readRecordOriginal(storage: Pick<Storage, 'getItem'> | null | undefined): boolean {
  try { return storage?.getItem(RECORD_ORIGINAL_KEY) === 'true'; } catch { return false; }
}
