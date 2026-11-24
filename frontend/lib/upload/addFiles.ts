import { apiOrigin } from '@/lib/api-config';
import { ChunkUploader } from './ChunkUploader';

/**
 * Adding video and audio files to a show: the one way the Library's "Add
 * recordings" and the editor's media bin send a file. Small files go in one
 * request (POST /api/upload), larger ones in resumable parts
 * (/api/uploads/multipart through ChunkUploader). Either way the server reads
 * the file by content and makes it a recording of the show, which is then
 * prepared for editing and transcribed by itself (backend createRecordingFromFile).
 */

export const DIRECT_LIMIT = 10 * 1024 * 1024;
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

async function sendSmall(file: File, projectId: string, multitrack?: string): Promise<void> {
  const form = new FormData();
  // Text fields before the file, so the server has them when the file arrives.
  form.append('projectId', projectId);
  form.append('name', file.name);
  if (multitrack) form.append('multitrack', multitrack);
  form.append('file', file);
  const token = localStorage.getItem('token');
  const r = await fetch(`${apiOrigin()}/api/upload`, { method: 'POST', credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
  if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { message?: string }).message || 'Upload failed');
}

function sendLarge(file: File, projectId: string, onProgress: (p: number) => void, multitrack?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const up = new ChunkUploader({
      file, projectId, multitrack,
      onProgress: (p) => onProgress(p.progress),
      onComplete: () => resolve(),
      onError: (e) => reject(e),
      // A half-finished upload of the same file picks up where it stopped.
      onResumePrompt: (_saved, resume) => resume(),
    });
    void up.start().catch(reject);
  });
}

/**
 * Sends one file to a show. `onProgress` (0-100) is called for files sent in parts.
 * `multitrack`: the file's slot in a take of several files imported together (lib/upload/multitrack.ts).
 */
export async function addFileToShow(file: File, projectId: string, onProgress: (percent: number) => void = () => undefined, multitrack?: string): Promise<void> {
  if (file.size <= DIRECT_LIMIT) await sendSmall(file, projectId, multitrack);
  else await sendLarge(file, projectId, onProgress, multitrack);
}
