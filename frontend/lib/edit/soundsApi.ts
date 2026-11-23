import { api } from '@/lib/api';
import { API_BASE_URL } from '@/lib/api-config';

/** The editor's sound library over REST (/api/edit-sounds). Shapes mirror backend controllers/editSoundController.ts. */

/** `src` is what an edit stores; `duration` in seconds. */
export interface LibrarySound { id: string; name: string; src: string; file: string; format: string; sizeBytes: number; duration: number; createdAt: string }

type Reply<T> = { success?: boolean; status?: number; message?: string } & Partial<T>;

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
export const ACCEPT_AUDIO = 'audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/wave,audio/mp4,audio/x-m4a,audio/aac,audio/ogg,.mp3,.wav,.m4a,.aac,.ogg';

export async function listSounds(): Promise<LibrarySound[] | null> {
  const r = (await api.get('/api/edit-sounds')) as Reply<{ sounds: LibrarySound[] }>;
  return r.success && Array.isArray(r.sounds) ? r.sounds : null;
}

/** The waveform: loudest sample per 1/per s, 0..255. */
export async function loadSoundPeaks(id: string): Promise<{ per: number; peaks: number[] } | null> {
  const r = (await api.get(`/api/edit-sounds/${id}/peaks`)) as Reply<{ per: number; peaks: number[] }>;
  return r.success && Array.isArray(r.peaks) && typeof r.per === 'number' ? { per: r.per, peaks: r.peaks } : null;
}

export async function renameSound(id: string, name: string): Promise<LibrarySound | null> {
  const r = (await api.patch(`/api/edit-sounds/${id}`, { name })) as Reply<{ sound: LibrarySound }>;
  return r.success && r.sound ? r.sound : null;
}

/** Answers why not when it cannot be deleted (still used in an edit). */
export async function deleteSound(id: string): Promise<{ ok: boolean; message?: string }> {
  const r = (await api.delete(`/api/edit-sounds/${id}`)) as Reply<object>;
  return { ok: Boolean(r.success), message: r.message };
}

/** Uploads a sound with progress (0..1). The server decides by the file's content whether it is a sound it accepts. */
export function uploadSound(file: Blob, name: string, onProgress?: (fraction: number) => void): Promise<{ sound?: LibrarySound; message?: string }> {
  if (file.size > MAX_UPLOAD_BYTES) return Promise.resolve({ message: 'Sound files can be up to 50 MB.' });
  return new Promise((resolve) => {
    const form = new FormData();
    form.append('name', name);
    form.append('file', file, name);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE_URL}/api/edit-sounds`);
    xhr.withCredentials = true;
    const token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    xhr.onload = () => {
      let body: Reply<{ sound: LibrarySound }> = {};
      try { body = JSON.parse(xhr.responseText) as Reply<{ sound: LibrarySound }>; } catch { /* not JSON */ }
      resolve(xhr.status === 201 && body.sound ? { sound: body.sound } : { message: body.message || 'Could not upload that sound.' });
    };
    xhr.onerror = () => resolve({ message: 'Could not upload that sound. Check the connection and try again.' });
    xhr.send(form);
  });
}
