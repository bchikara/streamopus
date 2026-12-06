import mongoose from 'mongoose';
import { Edit, Export, Project, Recording } from '../../models/Project';
import { Track } from '../../models/Track';
import { Transcript } from '../../models/Transcript';
import { Clip } from '../../models/Clip';
import { RepurposeDraft } from '../../models/RepurposeDraft';
import { MetadataDraft } from '../../models/MetadataDraft';
import { ChapterSet } from '../../models/Chapter';
import { objectSize } from '../r2Service';
import { NOT_TRASHED } from '../../utils/trashRules';
import { extOf, safeSegment, uniquePath } from '../../utils/contentExportRules';
import { transcriptTexts, clipCaptions, type TranscriptLean } from './textFiles';
import { extraFiles } from './extras';
import type { ExportPlanScope, FileKind, PlannedFile } from './types';

/**
 * What goes into an export: every take of the shows in scope (not the ones
 * in the Trash), each in its own folder with its original tracks, the mixed
 * file, its transcript as txt/srt/vtt, the files of its edits' exports, its
 * made clips with their captions, and its writing (show notes, titles,
 * chapters) as JSON. Then posts and podcasts (extras.ts). Every path is made
 * by utils/contentExportRules.ts; sizes come from the database or a HEAD
 * request, so parts can be planned before anything is downloaded. A stored
 * file that is gone is listed under `missing` in the manifest.
 */

type Id = mongoose.Types.ObjectId;
interface RecLean { _id: Id; projectId: Id; name: string; createdAt: Date; duration?: number; sessionId?: Id }
interface TrackLean { _id: Id; s3Key?: string; size?: number; sourceType?: string; sourceName?: string; type?: string; isTranslatedTrack?: boolean; targetLanguage?: string; format?: string }

export interface Collected { files: PlannedFile[]; missing: Array<{ path: string; reason: string }>; recordings: number }

const ours = (key?: string): key is string => typeof key === 'string' && key.startsWith('uploads/');

export class Collector {
  readonly files: PlannedFile[] = [];
  readonly missing: Array<{ path: string; reason: string }> = [];
  private used = new Set<string>();
  private dirs = new Set<string>();

  /** A folder name unique among its siblings. */
  dir(parent: string[], name: string): string[] {
    const base = safeSegment(name);
    for (let n = 1; ; n++) {
      const seg = n === 1 ? base : `${base}-${n}`;
      const key = [...parent, seg].join('/').toLowerCase();
      if (!this.dirs.has(key)) { this.dirs.add(key); return [...parent, seg]; }
    }
  }

  async object(dir: string[], name: string, kind: FileKind, key: string | undefined, knownSize: number | undefined, about?: PlannedFile['about']): Promise<void> {
    const path = uniquePath(this.used, dir, safeSegment(name));
    if (!ours(key)) { this.missing.push({ path, reason: 'not stored by Cue' }); return; }
    const size = knownSize && knownSize > 0 ? knownSize : await objectSize(key);
    if (size === null) { this.missing.push({ path, reason: 'file not found in storage' }); return; }
    this.files.push({ path, kind, sizeBytes: size, source: { kind: 'object', key }, ...(about ? { about } : {}) });
  }

  text(dir: string[], name: string, kind: FileKind, body: string, about?: PlannedFile['about']): void {
    const data = Buffer.from(body, 'utf8');
    const path = uniquePath(this.used, dir, safeSegment(name));
    this.files.push({ path, kind, sizeBytes: data.length, source: { kind: 'text', make: async () => data }, ...(about ? { about } : {}) });
  }

  /** A text file made again when it is written (transcripts can be large; they are not all held at once). */
  lazy(dir: string[], name: string, kind: FileKind, sizeBytes: number, make: () => Promise<Buffer>, about?: PlannedFile['about']): void {
    const path = uniquePath(this.used, dir, safeSegment(name));
    this.files.push({ path, kind, sizeBytes, source: { kind: 'text', make }, ...(about ? { about } : {}) });
  }
}

function trackName(t: TrackLean): string {
  const ext = extOf(t.s3Key, t.format || (t.type === 'audio' ? 'm4a' : 'mp4'));
  if (t.sourceType === 'program') return `mixed.${ext}`;
  if (t.isTranslatedTrack) return `dub-${t.targetLanguage ?? 'other'}.${ext}`;
  return `${t.sourceName || t.sourceType || 'track'}-${t.type ?? 'media'}.${ext}`;
}

async function addTracks(c: Collector, dir: string[], rec: RecLean, about: PlannedFile['about']): Promise<void> {
  const tracks = await Track.find({ recordingId: rec._id, status: 'ready' }).select('s3Key size sourceType sourceName type isTranslatedTrack targetLanguage format').sort({ createdAt: 1 }).lean<TrackLean[]>();
  for (const t of tracks) {
    const program = t.sourceType === 'program';
    await c.object(program ? dir : [...dir, 'tracks'], trackName(t), program ? 'mixed' : 'track', t.s3Key, t.size, about);
  }
}

async function addEdits(c: Collector, dir: string[], rec: RecLean, about: PlannedFile['about']): Promise<void> {
  const edits = await Edit.find({ recordingId: rec._id, ...NOT_TRASHED }).select('name').lean<Array<{ _id: Id; name: string }>>();
  const editName = new Map(edits.map((e) => [String(e._id), e.name]));
  const exports = await Export.find({ recordingId: rec._id, status: { $in: ['ready', 'completed'] } }).select('editId name files').sort({ createdAt: 1 })
    .lean<Array<{ editId?: Id; name: string; files?: Array<{ key: string; name: string; sizeBytes: number }> }>>();
  const folders = new Map<string, string[]>();
  for (const x of exports) {
    if (x.editId && !editName.has(String(x.editId))) continue;
    const label = x.editId ? editName.get(String(x.editId)) ?? 'Edit' : 'Exports';
    const group = x.editId ? String(x.editId) : 'none';
    if (!folders.has(group)) folders.set(group, c.dir([...dir, 'edits'], label));
    for (const f of x.files ?? []) await c.object(folders.get(group)!, f.name || `${x.name}.${extOf(f.key)}`, 'edit-export', f.key, f.sizeBytes, about);
  }
}

async function addClips(c: Collector, dir: string[], rec: RecLean, words: TranscriptLean | null, about: PlannedFile['about']): Promise<void> {
  const clips = await Clip.find({ recordingId: rec._id }).select('title startSec endSec adjustedStartSec adjustedEndSec status score s3Key renders.aspect renders.s3Key renders.size kind')
    .sort({ startSec: 1 }).lean<Array<{ _id: Id; title?: string; startSec: number; endSec: number; adjustedStartSec?: number; adjustedEndSec?: number; status: string; score?: number; s3Key?: string; kind?: string; renders?: Array<{ aspect: string; s3Key: string; size?: number }> }>>();
  if (!clips.length) return;
  const list: unknown[] = [];
  for (const clip of clips) {
    const start = clip.adjustedStartSec ?? clip.startSec; const end = clip.adjustedEndSec ?? clip.endSec;
    const title = clip.title || 'Clip';
    const renders = clip.renders?.length ? clip.renders : clip.s3Key ? [{ aspect: '', s3Key: clip.s3Key, size: undefined }] : [];
    for (const r of renders) await c.object([...dir, 'clips'], `${title}${r.aspect ? `-${r.aspect.replace(':', 'x')}` : ''}.${extOf(r.s3Key, 'mp4')}`, 'clip', r.s3Key, r.size, about);
    const captions = renders.length && words ? clipCaptions(words, start, end) : null;
    if (captions) c.text([...dir, 'clips'], `${title}.srt`, 'caption', captions, about);
    list.push({ id: String(clip._id), title, startSec: start, endSec: end, status: clip.status, score: clip.score ?? null, kind: clip.kind ?? 'clip', files: renders.length });
  }
  c.text([...dir, 'clips'], 'clips.json', 'json', JSON.stringify(list, null, 2), about);
}

async function addWriting(c: Collector, dir: string[], rec: RecLean, about: PlannedFile['about']): Promise<void> {
  const [drafts, meta, chapters] = await Promise.all([
    RepurposeDraft.find({ recordingId: rec._id }).select('kind body updatedAt').lean<Array<{ kind: string; body: string; updatedAt?: Date }>>(),
    MetadataDraft.findOne({ recordingId: rec._id }).select('titles title description youtube updatedAt').lean<Record<string, unknown> | null>(),
    ChapterSet.findOne({ recordingId: rec._id }).select('chapters').lean<{ chapters?: Array<{ startSec: number; title: string }> } | null>(),
  ]);
  if (!drafts.length && !meta && !chapters?.chapters?.length) return;
  for (const d of drafts) if (d.body.trim()) c.text([...dir, 'writing'], `${d.kind}.md`, 'writing', d.body, about);
  const notes = {
    writing: drafts.map((d) => ({ kind: d.kind, body: d.body, updatedAt: d.updatedAt ?? null })),
    titlesAndDescription: meta ? { titles: meta.titles ?? [], title: meta.title ?? '', description: meta.description ?? '', youtube: meta.youtube ?? null } : null,
    chapters: (chapters?.chapters ?? []).map((ch) => ({ startSec: ch.startSec, title: ch.title })),
  };
  c.text(dir, 'show-notes.json', 'json', JSON.stringify(notes, null, 2), about);
}

async function addRecording(c: Collector, showDir: string[], rec: RecLean, showName: string): Promise<void> {
  const dir = c.dir(showDir, `${rec.createdAt.toISOString().slice(0, 10)} ${rec.name}`);
  const about = { recordingId: String(rec._id), recording: rec.name, show: showName };
  await addTracks(c, dir, rec, about);
  const load = () => Transcript.findOne({ recordingId: rec._id }).select('words speakers fullText language').lean<TranscriptLean | null>();
  const transcript = await load();
  // Measured now, written again when the archive is made: a long transcript is not held in memory meanwhile.
  for (const f of transcript ? transcriptTexts(transcript) : []) {
    c.lazy(dir, f.name, 'transcript', Buffer.byteLength(f.body, 'utf8'), async () => {
      const now = await load();
      return Buffer.from((now ? transcriptTexts(now) : []).find((x) => x.name === f.name)?.body ?? '', 'utf8');
    }, about);
  }
  await addEdits(c, dir, rec, about);
  await addClips(c, dir, rec, transcript, about);
  await addWriting(c, dir, rec, about);
  c.text(dir, 'recording.json', 'json', JSON.stringify({ id: String(rec._id), name: rec.name, show: showName, recordedAt: rec.createdAt, durationSec: rec.duration ?? 0 }, null, 2), about);
}

/** Every file of the scope, in the order they go into the archive. */
export async function collect(scope: ExportPlanScope): Promise<Collected> {
  const c = new Collector();
  const shows = await Project.find(scope.showFilter).select('name').sort({ createdAt: 1 }).lean<Array<{ _id: Id; name: string }>>();
  let recordings = 0;
  for (const show of shows) {
    const showDir = c.dir(['shows'], show.name);
    const recs = await Recording.find({ projectId: show._id, ...NOT_TRASHED }).select('projectId name createdAt duration sessionId').sort({ createdAt: 1 }).lean<RecLean[]>();
    for (const rec of recs) { await addRecording(c, showDir, rec, show.name); recordings++; }
  }
  await extraFiles(c, scope);
  return { files: c.files, missing: c.missing, recordings };
}
