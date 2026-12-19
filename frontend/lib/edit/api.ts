import { api } from '@/lib/api';
import { API_BASE_URL } from '@/lib/api-config';
import type { EditDoc } from './doc';
import type { PeakRate } from './timeline';
import type { ApprovalStatus } from '@/lib/approvals/api';

/** The editor's REST calls (/api/edits, /api/tracks/:id/peaks). Shapes mirror backend controllers/editController. */

/** `fps`: the file's frame rate when it was measured (added files); recordings made in Cue have none and are 30. */
export interface MediaRef { trackId: string; url: string; format: string; duration: number; width?: number; height?: number; hasAudio?: boolean; fps?: number }
/** One person in the take. With no separate `audio`, their sound is inside `video` (hasAudio). `hasAudio` on any camera: the file carries sound (Sync by sound). */
/** `host`: the show's owner. `angles`: their other cameras after `video` (multicam, lib/edit/angles.ts); absent with one camera. */
export interface SourcePerson { id: string; name: string; host?: boolean; video?: MediaRef; screen?: MediaRef; audio?: MediaRef; angles?: MediaRef[] }
export interface EditSource {
  recordingId: string; sessionKey: string; title: string; /** The show's name. */ show?: string; /** The show's id (its intro and outro). */ showId?: string; /** Length of the take, seconds. */ duration: number;
  audioOnly: boolean; hasTranscript: boolean; people: SourcePerson[]; program?: MediaRef;
  /** A picture added for the editor: its file and size; it has no people (backend services/stillRecording.ts). */
  still?: MediaRef & { width: number; height: number };
}
/** `docHash` changes only when the document does (a rename keeps it); `lastSave` is the id the editor gave the save that stored this. */
export interface Edit { id: string; name: string; recordingId: string; rev: number; docHash: string; doc: EditDoc; updatedAt: string; lastSave?: string }
/** `readyExports`: how many finished exports the edit has. */
/** `approval`: the status of the approval most recently changed among the edit's exports (backend services/approvals/gates.ts). */
export interface EditSummary { id: string; name: string; recordingId: string; duration: number; rev: number; readyExports: number; updatedAt: string; approval?: ApprovalStatus }
export interface Pin { id: string; at: number; label: string; kind: 'marker' | 'chapter' }

type Reply<T> = { success?: boolean; status?: number; message?: string } & Partial<T>;

export const mediaUrl = (ref: MediaRef) => `${API_BASE_URL}${ref.url}`;

/** Another take or file of the show the edit plays from, with its place on the source axis (doc.ts SOURCE_STRIDE). */
export type PlacedSource = EditSource & { at: number };

/** What the caller may do with an edit: viewers open it read only (collab-coediting). */
export interface EditAccess { canEdit: boolean; role: string }

/** `sources`: the added sources the document plays from (backend services/editSources.ts). */
export async function loadEdit(id: string): Promise<{ edit: Edit; source: EditSource; sources: PlacedSource[]; access: EditAccess } | 'missing' | 'failed'> {
  const r = (await api.get(`/api/edits/${id}`)) as Reply<{ edit: Edit; source: EditSource; sources: PlacedSource[]; access: EditAccess }>;
  if (r.success && r.edit && r.source) {
    const access = r.access && typeof r.access.canEdit === 'boolean' ? r.access : { canEdit: true, role: 'editor' };
    return { edit: r.edit, source: r.source, sources: Array.isArray(r.sources) ? r.sources : [], access };
  }
  return r.status === 404 || r.status === 400 ? 'missing' : 'failed';
}

/** The edit as stored now (after someone else saved), or null when it could not be read. */
export async function loadEditDoc(id: string): Promise<Edit | null> {
  const r = (await api.get(`/api/edits/${id}/doc`)) as Reply<{ edit: Edit }>;
  return r.success && r.edit && typeof r.edit.rev === 'number' ? r.edit : null;
}

/** One take or added file of the show, as the media bin lists it. `own`: the take this edit was made from. */
export interface BinItem {
  id: string; name: string; duration: number; createdAt: string; thumbnail: boolean; poster?: string | null; audioOnly: boolean; own: boolean;
  /** A file someone added (not a studio take): it can be renamed and removed from the bin. */ upload?: boolean;
  state: 'preparing' | 'editable' | 'error'; progress?: number; error?: string;
  /** A picture: its size. */ still?: { width: number; height: number };
}

/** A folder of the show's media bin (backend models/MediaFolder.ts): its name and the ids of what is in it. */
export interface BinFolder { id: string; name: string; items: string[]; createdAt: string }

/**
 * A show's takes and files, newest first, and its folders; null when they could not be loaded. `show`: another of
 * the owner's shows to browse (no folders then); `showId` is always the edit's own show, `viewing` the one listed.
 */
export async function loadBin(editId: string, show?: string): Promise<{ showId: string; viewing: string; items: BinItem[]; folders: BinFolder[] } | null> {
  const r = (await api.get(`/api/edits/${editId}/bin${show ? `?show=${encodeURIComponent(show)}` : ''}`)) as Reply<{ showId: string; viewing: string; items: BinItem[]; folders: BinFolder[] }>;
  if (!(r.success && Array.isArray(r.items) && r.showId)) return null;
  return { showId: r.showId, viewing: r.viewing ?? r.showId, items: r.items, folders: Array.isArray(r.folders) ? r.folders : [] };
}

/** Adds a picture (JPG, PNG, WebP, HEIC) to the edit's show; its bin row, or why it was refused. */
export async function uploadImage(editId: string, file: File): Promise<{ item: BinItem } | { message: string }> {
  const form = new FormData();
  form.append('file', file);
  form.append('name', file.name);
  try {
    const res = await fetch(`${API_BASE_URL}/api/edits/${editId}/images`, { method: 'POST', credentials: 'include', body: form });
    const r = (await res.json().catch(() => ({}))) as Reply<{ item: BinItem }>;
    if (res.ok && r.success && r.item) return { item: r.item };
    return { message: r.message || 'The picture did not upload. Try again.' };
  } catch {
    return { message: 'The picture did not upload. Check the connection and try again.' };
  }
}

/** What a take or file of the show plays, to add it to the edit; a reason when it cannot be added (yet). */
export async function loadSource(editId: string, recordingId: string): Promise<{ source: EditSource } | { message: string }> {
  const r = (await api.get(`/api/edits/${editId}/sources/${recordingId}`)) as Reply<{ source: EditSource }>;
  if (r.success && r.source) return { source: r.source };
  return { message: r.message || 'That recording could not be opened. Try again.' };
}

export async function listEdits(recordingId: string): Promise<EditSummary[] | null> {
  const r = (await api.get(`/api/edits?recordingId=${encodeURIComponent(recordingId)}`)) as Reply<{ edits: EditSummary[] }>;
  return r.success && Array.isArray(r.edits) ? r.edits : null;
}

export async function createEdit(recordingId: string, name?: string): Promise<{ edit?: Edit; message?: string }> {
  const r = (await api.post('/api/edits', { recordingId, ...(name ? { name } : {}) })) as Reply<{ edit: Edit }>;
  return r.success && r.edit ? { edit: r.edit } : { message: r.message };
}

export async function duplicateEdit(id: string): Promise<Edit | null> {
  const r = (await api.post(`/api/edits/${id}/duplicate`)) as Reply<{ edit: Edit }>;
  return r.success && r.edit ? r.edit : null;
}

export async function deleteEdit(id: string): Promise<boolean> {
  return Boolean(((await api.delete(`/api/edits/${id}`)) as Reply<object>).success);
}

/** `doc`: the document as the server stored it (it drops what it cannot keep). `refused`: the server will not take this document as it is (too many clips, too large); sending it again will not help. `unanswered`: no answer came, so the save may or may not have been stored. `theirs`: on a conflict, the edit as stored now (someone else saved first). */
export type SaveReply = { ok: true; rev: number; docHash: string; name: string; doc?: EditDoc } | { ok: false; conflict: boolean; refused: boolean; unanswered: boolean; message?: string; theirs?: Edit };
/** `saveId` names this save; `after` lists this editor's earlier saves whose answers were never seen (the server then accepts the save on top of any of them). */
export interface SaveBody { name?: string; doc?: EditDoc; rev: number; saveId?: string; after?: string[] }

/** Browsers let a request outlive its page only while its body is small (64 KiB for all such requests together). */
const KEEPALIVE_MAX_BYTES = 60_000;
/** True when a save this large can still be finished by the browser after the page has gone. */
export const outlivesPage = (bodyText: string): boolean => new Blob([bodyText]).size < KEEPALIVE_MAX_BYTES;

/**
 * Saves the name, the document or both. `conflict`: the stored edit is newer
 * than `rev`; `theirs` is that edit, to merge onto. Sent so the browser finishes it even
 * if the tab closes mid-save, when the body is small enough to allow that
 * (`outlivesPage`); a larger one is an ordinary request that dies with the page.
 */
export async function saveEdit(id: string, body: SaveBody, signal?: AbortSignal): Promise<SaveReply> {
  const text = JSON.stringify(body);
  try {
    const res = await fetch(`${API_BASE_URL}/api/edits/${id}`, { method: 'PUT', keepalive: outlivesPage(text), credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: text, signal });
    const r = (await res.json().catch(() => ({}))) as Reply<{ rev: number; docHash: string; name: string; doc: EditDoc; edit: Edit }>;
    if (res.ok && r.success && typeof r.rev === 'number') return { ok: true, rev: r.rev, docHash: r.docHash ?? '', name: r.name ?? '', doc: r.doc };
    const theirs = res.status === 409 && r.edit && typeof r.edit.rev === 'number' ? r.edit : undefined;
    return { ok: false, conflict: res.status === 409, refused: res.status === 400 || res.status === 413, unanswered: false, message: r.message, ...(theirs ? { theirs } : {}) };
  } catch {
    return { ok: false, conflict: false, refused: false, unanswered: true };
  }
}

/** `retryMs`: ask again after this long (still being drawn, or the drawing failed and may work later). An empty `peaks` is a file with no sound. */
export type PeaksReply = { state: 'ready'; per: number; peaks: number[] } | { state: 'later'; retryMs: number } | { state: 'failed' };

/** A track's whole waveform at `per` points a second (the browser keeps it for a day). */
export async function loadPeaks(trackId: string, per: PeakRate): Promise<PeaksReply> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/tracks/${trackId}/peaks?per=${per}`, { credentials: 'include' });
    if (res.status === 202) return { state: 'later', retryMs: 0 };
    if (res.status === 500 || res.status === 429) return { state: 'later', retryMs: 60_000 };
    if (!res.ok) return { state: 'failed' };
    const body = (await res.json()) as { per?: number; peaks?: number[] };
    return Array.isArray(body.peaks) ? { state: 'ready', per: body.per ?? per, peaks: body.peaks } : { state: 'failed' };
  } catch {
    return { state: 'failed' };
  }
}

/** The take's marked moments and chapter starts, as pins for the timeline (SOURCE seconds). */
export async function loadPins(recordingId: string): Promise<Pin[]> {
  const [m, c] = await Promise.all([
    api.get(`/api/recordings/${recordingId}/markers`) as Promise<Reply<{ markers: Array<{ id: string; at: number; label?: string }> }>>,
    api.get(`/api/recordings/${recordingId}/chapters`) as Promise<Reply<{ chapters: Array<{ id: string; start: number; title: string }> }>>,
  ]);
  const markers: Pin[] = (m.markers ?? []).map((x) => ({ id: `m-${x.id}`, at: x.at, label: x.label || 'Marked moment', kind: 'marker' }));
  const chapters: Pin[] = (c.chapters ?? []).map((x) => ({ id: `c-${x.id}`, at: x.start, label: x.title, kind: 'chapter' }));
  return [...markers, ...chapters].sort((a, b) => a.at - b.at);
}
