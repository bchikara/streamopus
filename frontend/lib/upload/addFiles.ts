import { uploadQueue, DIRECT_LIMIT } from './uploadQueue';
import type { JobState } from './scheduler';

/**
 * Adding video and audio files to a show: the one way the Library's "Add
 * recordings" and the editor's media bin send a file. Every file goes through
 * the tab's upload queue (lib/upload/uploadQueue, shown in the upload tray):
 * two files at a time, small ones in one request (POST /api/upload), larger
 * ones in resumable parts (/api/uploads/multipart through ChunkUploader).
 * Either way the server reads the file by content and makes it a recording of
 * the show, which is then prepared for editing and transcribed by itself
 * (backend createRecordingFromFile).
 */

export { DIRECT_LIMIT };
/** The server's ceiling for one added file (backend UPLOAD_MAX_GB, default 10); it refuses larger ones too. */
export const MAX_GB = 10;
const MEDIA_EXT = /\.(mp4|mov|m4v|webm|mkv|avi|mts|m2ts|3gp|mp3|wav|m4a|aac|ogg|oga|opus|flac|aif|aiff|caf|wma|wmv)$/i;
/** For a file input. */
export const MEDIA_ACCEPT = 'video/*,audio/*,.mkv,.avi,.mts,.flac,.opus,.m4a,.caf';

/**
 * Worth sending: the browser says audio or video, or it gave no type (or a
 * generic one) for a file named like media or with no extension at all. The
 * server reads the content and refuses anything that is not a recording.
 */
export function looksLikeMedia(f: File): boolean {
  if (f.type.startsWith('video/') || f.type.startsWith('audio/')) return true;
  if (f.type && f.type !== 'application/octet-stream') return false;
  return MEDIA_EXT.test(f.name) || !f.name.includes('.');
}

export function sizeText(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

export interface AddFileOptions {
  /** The file's slot in a take of several files imported together (lib/upload/multitrack.ts). */
  multitrack?: string;
  /** Shown in the upload tray under the file's name. */
  projectName?: string;
  /** queued, uploading, paused, stopped (lost connection, Retry in the tray), done, failed, cancelled. */
  onState?: (state: JobState) => void;
}

/**
 * Sends one file to a show; resolves with the new recording's id (null when the
 * server did not say) once it is in, rejects when refused or
 * cancelled. `onProgress` is 0-100. A file paused or stopped in the tray stays
 * pending until it is resumed there.
 */
export function addFileToShow(file: File, projectId: string, onProgress: (percent: number) => void = () => undefined, multitrackOrOptions?: string | AddFileOptions): Promise<string | null> {
  const o: AddFileOptions = typeof multitrackOrOptions === 'string' ? { multitrack: multitrackOrOptions } : multitrackOrOptions ?? {};
  return uploadQueue.add(file, projectId, { ...o, onProgress });
}
