import { env } from '../../config/env';
import { probeMedia, type MediaProbe } from './probe';

/**
 * Whether a file added to the Library is taken, for both upload routes: a
 * size ceiling, and the content read by ffprobe (a renamed PDF is refused,
 * an MP4 with no extension is taken).
 */

export const MAX_UPLOAD_BYTES = env.UPLOAD_MAX_GB * 1024 ** 3;
export const NOT_MEDIA = 'This file is not a video or audio file Cue can read. Add a video (MP4, MOV, WebM, MKV, AVI) or audio (MP3, WAV, M4A, AAC, OGG, Opus, FLAC).';

export function tooLarge(bytes: number): string | null {
  return bytes > MAX_UPLOAD_BYTES ? `Files can be up to ${env.UPLOAD_MAX_GB} GB each. This one is ${(bytes / 1024 ** 3).toFixed(1)} GB.` : null;
}

export type Admission = { ok: true; probe: MediaProbe } | { ok: false; status: number; message: string };

/**
 * `hint`: what the browser said the file is, used only when storage could
 * not be reached to read it; the prepare job reads it again and says so if
 * it is not a recording after all.
 */
export async function admitFile(input: string, hint?: { kind: 'video' | 'audio'; mimeType: string }): Promise<Admission> {
  const read = await probeMedia(input);
  if (read.ok) return read;
  if (read.reason === 'unreadable' && hint) {
    return { ok: true, probe: { kind: hint.kind, container: '', mimeType: hint.mimeType, duration: 0, bitrate: 0, hasVideo: hint.kind === 'video', hasAudio: true, rotation: 0 } };
  }
  return { ok: false, status: 415, message: NOT_MEDIA };
}
