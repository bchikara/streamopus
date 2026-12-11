/**
 * What each stream canvas is encoded at. Landscape follows the setup's
 * quality (720p or 1080p); the vertical and square versions are always 1080
 * lines wide. Without explicit options LiveKit falls back to its own preset,
 * which ignored the setup's choice for landscape (perf audit 2026-11-26).
 * Bitrates match the setup editor's promise (frontend components/tape/setups/platforms.ts outputOf).
 */

export type StreamCanvas = 'landscape' | 'portrait' | 'square';
export type StreamQuality = '720p' | '1080p';

export interface CanvasEncoding {
  layout: string;
  width: number;
  height: number;
  framerate: number;
  /** kbps */
  videoBitrate: number;
  /** kbps */
  audioBitrate: number;
  /** Hz */
  audioFrequency: number;
  /** Seconds between keyframes (every platform asks for 2-4). */
  keyFrameInterval: number;
}

/** A canvas's shared preset encoding (utils/streamPresets.ts canvasEncodingFor). */
export interface PresetEncoding { width: number; height: number; framerate: number; videoBitrate: number; audioBitrate: number; audioFrequency: number; keyFrameInterval: number }

const FPS = 30;
const AUDIO_KBPS = 128;

export const isStreamQuality = (v: unknown): v is StreamQuality => v === '720p' || v === '1080p';

/**
 * The encoding for one canvas; an unknown or missing quality reads as 1080p
 * (the setup default). With the destinations' presets, their shared settings
 * win (stream-platform-presets), never more than 1080 lines or 30 fps.
 */
export function canvasEncoding(format: StreamCanvas, quality?: unknown, preset?: PresetEncoding): CanvasEncoding {
  const layout = format === 'landscape' ? 'stage' : format;
  if (preset) {
    const lines = Math.min(preset.width, preset.height);
    if (lines <= 1080 && preset.framerate <= FPS && preset.videoBitrate > 0) return { layout, ...preset };
  }
  const base = { framerate: FPS, audioBitrate: AUDIO_KBPS, audioFrequency: 48000, keyFrameInterval: 2 };
  if (format === 'portrait') return { ...base, layout: 'portrait', width: 1080, height: 1920, videoBitrate: 4500 };
  if (format === 'square') return { ...base, layout: 'square', width: 1080, height: 1080, videoBitrate: 4500 };
  const q: StreamQuality = isStreamQuality(quality) ? quality : '1080p';
  return q === '720p'
    ? { ...base, layout: 'stage', width: 1280, height: 720, videoBitrate: 3000 }
    : { ...base, layout: 'stage', width: 1920, height: 1080, videoBitrate: 4500 };
}
