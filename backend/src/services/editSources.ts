import mongoose from 'mongoose';
import { Recording } from '../models/Project';
import { isUpload } from './mediaBin/rules';
import { buildEditSource, sourceDuration, type EditSource, type OwnedRecording } from './editSource';
import { sanitizeEditDoc, type EditDoc, type EditSourceRef, type SanitizedEdit } from '../utils/editSchema';
import { ANY_VIEWER, sameWorkspaceShows } from './workspaceAccess';
import { posterOf } from './posterUrl';
import { NOT_TRASHED } from '../utils/trashRules';

/**
 * The other takes and added files an edit plays from (EditDoc.sources), and
 * the show's media bin. An edit may use recordings of any show of the account
 * that owns the edit's take (the bin's "Other shows" adds a reference to one,
 * nothing is copied): every id the editor sends is checked here against the
 * shows of that owner, so a recording of another account is never read,
 * played or exported. Playback (streamService validateAccess) already allows
 * any track of the owner's shows, and the export reads sources through here.
 * A recording deleted from its show later is left out (the editor says the
 * source is gone). A file still being prepared (or one that failed) cannot be added
 * yet; once it can, it is used like any take.
 */

interface RecordingLean extends OwnedRecording { createdAt?: Date; thumbnail?: string; posterKey?: string; status?: string; prep?: { state?: string; editable?: boolean; progress?: number; error?: string } }

const RECORDING_FIELDS = 'projectId sessionId name duration audioOnly transcriptId participants prep.state prep.editable prep.progress prep.error thumbnail posterKey status createdAt still';
const validIds = (ids: unknown[]): string[] => Array.from(new Set(ids.filter((x): x is string => typeof x === 'string' && mongoose.Types.ObjectId.isValid(x)))).slice(0, 60);
const editable = (r: RecordingLean) => !r.prep || r.prep.editable === true;

/**
 * Who is asking (security review 2026-12-20): `userId` = the person, whose
 * workspace membership decides whether the workspace's other shows count
 * (a guest on the show gets that show alone); `keep` = source ids already in
 * the stored document, which a member added and the server checked then, so
 * a guest editing the same edit keeps them instead of losing them on save.
 * ANY_VIEWER is for server work on a document already checked (export jobs).
 */
export interface SourceViewer { userId: string | typeof ANY_VIEWER; keep?: unknown[] }

/** The shows of the workspace the take's show is in, for this viewer (the take's own show first; services/workspaceAccess.ts). */
export async function ownerShows(main: Pick<OwnedRecording, 'projectId'>, viewer: SourceViewer['userId']): Promise<mongoose.Types.ObjectId[]> {
  const all = await sameWorkspaceShows(main.projectId, viewer);
  return [main.projectId, ...all.filter((id) => String(id) !== String(main.projectId))];
}

/** Recordings among `ids` this viewer may use with this take, editable ones only. The take's own show was already checked to be the caller's. */
async function showRecordings(main: OwnedRecording, ids: unknown[], viewer: SourceViewer): Promise<RecordingLean[]> {
  const wanted = validIds(ids).filter((id) => id !== String(main._id));
  if (wanted.length === 0) return [];
  const mine = await ownerShows(main, viewer.userId);
  const keep = new Set(validIds(viewer.keep ?? []));
  const kept = wanted.filter((id) => keep.has(id));
  const shows = kept.length ? await ownerShows(main, ANY_VIEWER) : mine;
  const rows = await Recording.find({ _id: { $in: wanted }, projectId: { $in: shows } }).select(RECORDING_FIELDS).lean<RecordingLean[]>();
  const inMine = new Set(mine.map(String));
  return rows.filter((r) => editable(r) && (inMine.has(String(r.projectId)) || keep.has(String(r._id))));
}

/** The ids an edit document names as sources (unchecked). */
export function sourceIdsOf(raw: unknown): unknown[] {
  const list = raw && typeof raw === 'object' && Array.isArray((raw as { sources?: unknown }).sources) ? (raw as { sources: unknown[] }).sources : [];
  return list.map((s) => (s && typeof s === 'object' ? (s as { id?: unknown }).id : undefined));
}

/** Length in seconds of each source the edit may use, by recording id. */
export async function knownSources(main: OwnedRecording, ids: unknown[], viewer: SourceViewer): Promise<Map<string, number>> {
  const rows = await showRecordings(main, ids, viewer);
  const out = new Map<string, number>();
  await Promise.all(rows.map(async (r) => { const d = await sourceDuration(r); if (d > 0) out.set(String(r._id), d); }));
  return out;
}

/** A document cleaned for this edit, its added sources checked against the show. Use this, not sanitizeEditDoc, wherever a stored or sent document is read. */
export async function sanitizeForTake(raw: unknown, main: OwnedRecording, viewer: SourceViewer): Promise<SanitizedEdit> {
  const [duration, known] = await Promise.all([sourceDuration(main), knownSources(main, sourceIdsOf(raw), viewer)]);
  return sanitizeEditDoc(raw, duration, known, String(main._id));
}

/** An added source as the editor plays it: the take's people and files, and where it sits on the source axis. */
export type PlacedSource = EditSource & { at: number };

/** What each of the document's added sources plays. A source that is gone (deleted since) is left out. */
export async function addedSources(doc: Pick<EditDoc, 'sources'>, main: OwnedRecording, viewer: SourceViewer): Promise<PlacedSource[]> {
  const refs: EditSourceRef[] = doc.sources ?? [];
  if (refs.length === 0) return [];
  const rows = await showRecordings(main, refs.map((s) => s.id), viewer);
  const byId = new Map(rows.map((r) => [String(r._id), r]));
  const out: PlacedSource[] = [];
  for (const ref of refs) {
    const r = byId.get(ref.id);
    if (r) out.push({ ...(await buildEditSource(r)), at: ref.at });
  }
  return out;
}

/** One source a person may add, as the editor plays it; null when it is not in the take's show or not ready. */
export async function oneSource(main: OwnedRecording, recordingId: unknown, viewer: SourceViewer): Promise<EditSource | null> {
  const [r] = await showRecordings(main, [recordingId], viewer);
  return r ? buildEditSource(r) : null;
}

export interface BinItem {
  id: string; name: string; duration: number; createdAt: string; thumbnail: boolean; audioOnly: boolean;
  /** Public poster path (services/posterUrl.ts), null without a picture. */ poster: string | null;
  /** This edit's own take. */ own: boolean;
  /** A file someone added (not a studio take): it can be renamed and removed from the bin. */ upload: boolean;
  /** A picture (services/stillRecording.ts): its size. */ still?: { width: number; height: number };
  /** preparing / editable / error (studio takes are editable once recorded). */ state: 'preparing' | 'editable' | 'error';
  progress?: number; error?: string;
}

function stateOf(r: RecordingLean): Pick<BinItem, 'state' | 'progress' | 'error'> {
  if (r.prep?.state === 'error') return { state: 'error', ...(r.prep.error ? { error: r.prep.error } : {}) };
  if (r.prep && !r.prep.editable) return { state: 'preparing', ...(r.prep.progress !== undefined ? { progress: r.prep.progress } : {}) };
  if (!r.prep && r.status === 'error') return { state: 'error' };
  if (!r.prep && r.status === 'processing' && !(r.duration && r.duration > 0)) return { state: 'preparing' };
  return { state: 'editable' };
}

/** Every take and added file of a show (the edit's own unless another of the owner's is given), newest first, with what the bin shows for each. */
export async function binOf(main: OwnedRecording, projectId: mongoose.Types.ObjectId = main.projectId): Promise<BinItem[]> {
  const rows = await Recording.find({ projectId, ...NOT_TRASHED }).select(RECORDING_FIELDS).sort({ createdAt: -1 }).limit(300).lean<RecordingLean[]>();
  return Promise.all(rows.map(async (r) => {
    const s = stateOf(r);
    return {
      id: String(r._id), name: r.name, duration: s.state === 'editable' ? await sourceDuration(r) : r.duration ?? 0,
      createdAt: (r.createdAt ?? new Date(0)).toISOString(), thumbnail: Boolean(r.thumbnail), poster: await posterOf(r), audioOnly: Boolean(r.audioOnly),
      own: String(r._id) === String(main._id), upload: isUpload(r), ...(r.still ? { still: { width: r.still.width, height: r.still.height } } : {}), ...s,
    };
  }));
}
