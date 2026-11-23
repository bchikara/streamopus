import type { MediaProbe } from './probe';

/**
 * Should the browser play the original, or a light copy made for it? Pure, so
 * it is checked on its own (__checks__/media-preview.check.ts).
 *
 * `blocking`: the original does not play in every browser we support (HEVC,
 * ProRes, AVI, most MKV, FLAC, ADTS AAC...), so the editor waits for the copy.
 * Otherwise the original plays and editing starts at once; a copy made only
 * because the file is heavy (over 1080p, high bitrate, far-apart keyframes,
 * index at the end) replaces it on the next open of the editor.
 * Export always reads the original, at full quality.
 */

export interface PreviewFacts {
  probe: MediaProbe;
  /** MP4/MOV: index before the media. Undefined: not MP4/MOV, or not known. */
  indexFirst?: boolean;
  /** Longest gap between keyframes in the first minute, seconds. */
  keyframeGapSec?: number;
}

/** `remux`: the streams are fine and only the index is at the end, so the copy is the same streams rewritten index first (seconds, lossless). */
export interface PreviewPlan { proxy: boolean; blocking: boolean; reason: string; remux?: boolean }

export const MAX_NATIVE_SHORT_SIDE = 1080;
export const MAX_NATIVE_FPS = 60;
export const MAX_NATIVE_VIDEO_BPS = 16_000_000;
export const MAX_KEYFRAME_GAP_SEC = 2;

const isMp4 = (c: string) => c.includes('mp4') || c.includes('mov');
const isMatroska = (c: string) => c.includes('matroska');
/** Matroska that browsers play as WebM: no index means no seeking and no length, so it is treated as heavy. */
const WEBM_VIDEO = new Set(['vp8', 'vp9']);
const WEBM_AUDIO = new Set(['opus', 'vorbis']);
const MP4_AUDIO = new Set(['aac', 'mp3']);
const PLAIN_PIXELS = new Set(['yuv420p', 'yuvj420p']);

function videoPlan(f: PreviewFacts): PreviewPlan {
  const p = f.probe;
  const v = p.videoCodec ?? '';
  const a = p.audioCodec;
  const pixelsOk = !p.pixFmt || PLAIN_PIXELS.has(p.pixFmt);
  let native = false;
  if (isMp4(p.container)) native = v === 'h264' && pixelsOk && (!a || MP4_AUDIO.has(a));
  else if (isMatroska(p.container) && p.mimeType === 'video/webm') native = WEBM_VIDEO.has(v) && pixelsOk && (!a || WEBM_AUDIO.has(a));
  if (!native) return { proxy: true, blocking: true, reason: `${v || 'unknown'} video${a ? ` with ${a} sound` : ''} in ${p.container.split(',')[0]} does not play in every browser` };

  const short = Math.min(p.width ?? 0, p.height ?? 0);
  const videoBps = p.bitrate;
  const heavy: string[] = [];
  if (short > MAX_NATIVE_SHORT_SIDE) heavy.push(`${p.width}x${p.height} is larger than 1080p`);
  if ((p.fps ?? 0) > MAX_NATIVE_FPS + 1) heavy.push(`${p.fps} fps`);
  if (videoBps > MAX_NATIVE_VIDEO_BPS) heavy.push(`${Math.round(videoBps / 1e6)} Mbps`);
  if ((f.keyframeGapSec ?? 0) > MAX_KEYFRAME_GAP_SEC) heavy.push(`keyframes ${f.keyframeGapSec} s apart`);
  if (isMatroska(p.container) && !p.duration) heavy.push('no index (seeking would be slow)');
  if (heavy.length) return { proxy: true, blocking: false, reason: `plays, but heavy to seek: ${heavy.join(', ')}` };
  if (isMp4(p.container) && f.indexFirst === false) return { proxy: true, blocking: false, remux: true, reason: 'plays, but its index is at the end of the file' };
  return { proxy: false, blocking: false, reason: 'plays and seeks well as it is' };
}

function audioPlan(f: PreviewFacts): PreviewPlan {
  const p = f.probe;
  const a = p.audioCodec ?? '';
  const c = p.container;
  const native =
    (c === 'mp3' && a === 'mp3')
    || (isMp4(c) && (a === 'aac' || a === 'mp3'))
    || (c === 'wav' && /^pcm_(s16le|s24le|u8|f32le)$/.test(a))
    || (isMatroska(c) && p.mimeType === 'audio/webm' && a === 'opus' && p.duration > 0);
  if (!native) return { proxy: true, blocking: true, reason: `${a || 'unknown'} sound in ${c.split(',')[0]} does not play or seek reliably in every browser` };
  if (isMp4(c) && f.indexFirst === false) return { proxy: true, blocking: false, remux: true, reason: 'plays, but its index is at the end of the file' };
  return { proxy: false, blocking: false, reason: 'plays and seeks well as it is' };
}

export function previewPlan(f: PreviewFacts): PreviewPlan {
  return f.probe.kind === 'video' ? videoPlan(f) : audioPlan(f);
}
