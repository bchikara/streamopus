/**
 * What the open camera and mic can really deliver, from the browser's own
 * report of the device (MediaStreamTrack.getCapabilities). Quality choices
 * above that are shown but disabled, so nobody picks 4K on a 1080p webcam and
 * gets a stretched 1080p file. Browsers that do not report capabilities
 * (older Firefox) leave every choice open.
 */

export type VideoQuality = '480p' | '720p' | '1080p' | '4k';

const SIZE: Record<VideoQuality, { w: number; h: number }> = {
  '480p': { w: 640, h: 480 },
  '720p': { w: 1280, h: 720 },
  '1080p': { w: 1920, h: 1080 },
  '4k': { w: 3840, h: 2160 },
};
const ORDER: VideoQuality[] = ['480p', '720p', '1080p', '4k'];

export interface CameraLimits { maxWidth: number; maxHeight: number; maxFps: number | null; top: VideoQuality }

export function cameraLimits(track: MediaStreamTrack | undefined | null): CameraLimits | null {
  if (!track || typeof track.getCapabilities !== 'function') return null;
  const c = track.getCapabilities() as MediaTrackCapabilities;
  const w = c.width?.max;
  const h = c.height?.max;
  if (!w || !h) return null;
  // A camera turned sideways reports its long edge as height: compare edges, not axes.
  const long = Math.max(w, h);
  const short = Math.min(w, h);
  const top = [...ORDER].reverse().find((q) => long >= SIZE[q].w && short >= SIZE[q].h) ?? '480p';
  return { maxWidth: w, maxHeight: h, maxFps: c.frameRate?.max ? Math.round(c.frameRate.max) : null, top };
}

export function qualityFits(q: VideoQuality, limits: CameraLimits | null): boolean {
  return !limits || ORDER.indexOf(q) <= ORDER.indexOf(limits.top);
}

export const qualityLabel = (q: VideoQuality) => (q === '4k' ? '4K' : q);

export interface MicReport { sampleRate: number | null; channels: number | null }

export function micReport(track: MediaStreamTrack | undefined | null): MicReport | null {
  if (!track) return null;
  const s = track.getSettings();
  const caps = typeof track.getCapabilities === 'function' ? (track.getCapabilities() as MediaTrackCapabilities) : {};
  const rate = s.sampleRate ?? (caps as { sampleRate?: { max?: number } }).sampleRate?.max ?? null;
  const ch = s.channelCount ?? (caps as { channelCount?: { max?: number } }).channelCount?.max ?? null;
  return { sampleRate: rate ?? null, channels: ch ?? null };
}

export function micLine(r: MicReport | null): string | null {
  if (!r || (!r.sampleRate && !r.channels)) return null;
  const parts = [r.sampleRate ? `${Math.round(r.sampleRate / 100) / 10} kHz` : null, r.channels ? (r.channels > 1 ? 'stereo' : 'mono') : null].filter(Boolean);
  return `Your mic gives ${parts.join(', ')}.`;
}
