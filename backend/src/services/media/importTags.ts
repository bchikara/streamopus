import type { MediaProbe } from './probe';

/**
 * Tags every added file gets by itself, read from the file (services/media/probe.ts):
 * when it was made, video or audio, how long, and the picture size with its
 * common name. Shown on the take in the Library. Pure; checked by
 * __checks__/import-tags.check.ts on a file made with ffmpeg.
 */

/** `avatar` = made by Cue's AI avatar (services/aiAvatar/): the Library labels it AI-generated. */
export type ImportOrigin = 'upload' | 'phone' | 'link' | 'drive' | 'dropbox' | 'avatar';

export interface ImportTags {
  /** From the file's own metadata (creation_time), ISO 8601; absent when the file does not say. */
  fileDate?: string;
  type: 'video' | 'audio';
  /** Seconds, rounded to a tenth; 0 when the file does not say (the prepare job measures it later). */
  duration: number;
  /** "1920x1080" as shown (after rotation). Video only. */
  resolution?: string;
  /** "4K", "1080p", "720p", "SD"; portrait pictures are named by their short side. */
  quality?: string;
  orientation?: 'landscape' | 'portrait' | 'square';
  origin: ImportOrigin;
}

function qualityOf(w: number, h: number): string {
  const short = Math.min(w, h);
  if (short >= 2160) return '4K';
  if (short >= 1440) return '1440p';
  if (short >= 1080) return '1080p';
  if (short >= 720) return '720p';
  return 'SD';
}

export function importTagsOf(probe: MediaProbe, origin: ImportOrigin): ImportTags {
  const tags: ImportTags = { type: probe.kind, duration: Math.round((probe.duration || 0) * 10) / 10, origin };
  if (probe.createdAt) tags.fileDate = probe.createdAt;
  if (probe.kind === 'video' && probe.width && probe.height) {
    tags.resolution = `${probe.width}x${probe.height}`;
    tags.quality = qualityOf(probe.width, probe.height);
    tags.orientation = probe.width === probe.height ? 'square' : probe.width > probe.height ? 'landscape' : 'portrait';
  }
  return tags;
}
