import { api } from '@/lib/api';

/**
 * Several files of one moment imported as one take ("Together, same moment"
 * in Add recordings; Riverside's "combine into one multitrack recording").
 * The take is made first with a slot per file (POST /api/recordings/multitrack),
 * each file is then sent into its slot (lib/upload/addFiles addFileToShow),
 * and the server syncs them by their sound (backend services/multitrack/).
 */

export type MultitrackRole = 'camera' | 'mic' | 'sync';
export interface PlannedFile { person: string; role: MultitrackRole }

export interface SyncFile {
  slot: number; name: string; person: string; role: MultitrackRole; arrived: boolean;
  found?: boolean; offsetMs?: number; confidence?: number; driftPpm?: number; nudgeMs: number; checkMs?: number;
  reason?: string; fps?: number; reference: boolean;
}
export interface SyncState { state: 'uploading' | 'syncing' | 'ready' | 'error'; error?: string; files: SyncFile[] }

export const ROLE_LABEL: Record<MultitrackRole, string> = { camera: 'Camera', mic: 'Mic', sync: 'Sync only' };

const VIDEO = /\.(mp4|mov|m4v|webm|mkv|avi|mts|m2ts|3gp|wmv)$/i;
const isVideo = (f: { name: string; type: string }) => f.type.startsWith('video/') || (!f.type.startsWith('audio/') && VIDEO.test(f.name));

/** "Alice mic.wav", "alice_cam.mp4", "bob-camera-2.MOV" -> "Alice", "alice", "bob". */
export function personFromName(name: string): string {
  const base = name.replace(/\.[^.]+$/, '').replace(/[_\-.]+/g, ' ').trim();
  const cut = base.replace(/\b(mic|microphone|audio|sound|track|cam|camera|video|wav|zoom|local|recording|rec|take|\d+)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  return (cut || base).slice(0, 80);
}

/** A first guess per file: a video is a camera, audio a mic; the person from the file name. */
export function planFiles(files: Array<{ name: string; type: string }>): PlannedFile[] {
  return files.map((f, i) => ({ person: personFromName(f.name) || `Person ${i + 1}`, role: isVideo(f) ? 'camera' : 'mic' }));
}

/** Why the plan cannot be sent yet, or null. */
export function planProblem(plan: PlannedFile[]): string | null {
  if (plan.length < 2) return 'Choose at least two files to put together.';
  if (plan.some((p) => !p.person.trim())) return 'Name the person in each file.';
  if (plan.every((p) => p.role === 'sync')) return 'At least one file must be a camera or a mic.';
  return null;
}

/** Makes the take; each file is then sent with its slot. */
export async function createTake(projectId: string, name: string, files: Array<{ name: string; size: number } & PlannedFile>): Promise<{ recordingId: string; slots: string[] }> {
  const r = (await api.post('/api/recordings/multitrack', { projectId, name, files })) as { success?: boolean; recordingId?: string; slots?: string[]; message?: string };
  if (!r.success || !r.recordingId || !r.slots) throw new Error(r.message || 'Could not start the recording.');
  return { recordingId: r.recordingId, slots: r.slots };
}

export async function readSync(recordingId: string): Promise<SyncState | null> {
  const r = (await api.get(`/api/recordings/${recordingId}/multitrack`)) as { success?: boolean; multitrack?: SyncState };
  return r.success && r.multitrack ? r.multitrack : null;
}

export async function sendNudges(recordingId: string, nudges: Array<{ slot: number; nudgeMs: number }>): Promise<string | null> {
  const r = (await api.post(`/api/recordings/${recordingId}/multitrack/nudge`, { nudges })) as { success?: boolean; message?: string };
  return r.success ? null : r.message || 'Could not move the file.';
}

/** One frame of the file in ms (30 fps when the file does not say). */
export const frameMs = (fps?: number): number => 1000 / (fps && fps > 0 ? fps : 30);

/** How sure the sync is, in words. */
export function syncWords(f: SyncFile): string {
  if (f.reference) return 'Reference';
  if (!f.found) return 'Not found';
  const c = f.confidence ?? 0;
  return c >= 0.8 ? 'Synced' : c >= 0.5 ? 'Synced, check it' : 'Weak match, check it';
}
