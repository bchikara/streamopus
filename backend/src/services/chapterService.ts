import mongoose from 'mongoose';
import { viewingAs } from '../startup/readOnlyGuard';
import { ChapterSet, type IChapterSet, type ChapterSetStatus } from '../models/Chapter';
import Marker from '../models/Marker';
import { markerFilterOf } from './markerScope';
import { Project, Recording } from '../models/Project';
import { Transcript, type ITranscriptWord } from '../models/Transcript';
import { CHAPTER_GENERATOR_VERSION, type ChapterMark } from './chapterDetectionService';
import { checkChapterEdits, generateChapters } from './chapterGenerator';
import { keyPhraseTitler, type ChapterTitler } from './chapterTitler';
import { aiChapterTitler } from './chapterTitlerAi';
import { getLlm } from './llm';
import { logger } from '../utils/logger';
import { namedWords, type SpeakerEntry } from '../utils/speakerNames';

/**
 * Chapters in the database: write Cue's draft once a take has a transcript,
 * hand the list to the Library, and keep the owner's edits. The detection
 * and title logic is pure and lives in chapterGenerator.ts.
 */

/** The model names chapters when AI writing is set up (falling back per title); else the transcript's key phrases. */
function titlerFor(ownerId: string, language?: string): ChapterTitler {
  const llm = getLlm();
  return llm.available ? aiChapterTitler(llm, ownerId, language) : keyPhraseTitler;
}

export interface ChapterView { id: string; start: number; title: string; source: string; edited: boolean }
export interface ChaptersView {
  /** 'none' = no transcript yet, so nothing to make chapters from. */
  status: ChapterSetStatus | 'none';
  chapters: ChapterView[];
  edited: boolean;
  generatedAt: string | null;
}

interface RecordingRef { _id: unknown; projectId: unknown; tempRecordingId?: string; duration?: number }

function view(set: IChapterSet | null): ChaptersView {
  if (!set) return { status: 'none', chapters: [], edited: false, generatedAt: null };
  return {
    status: set.status,
    chapters: set.chapters.map((c) => ({ id: String(c._id), start: c.startSec, title: c.title, source: c.source, edited: Boolean(c.edited) })),
    edited: Boolean(set.edited),
    generatedAt: set.generatedAt ? set.generatedAt.toISOString() : null,
  };
}

async function marksFor(recording: RecordingRef): Promise<ChapterMark[]> {
  // This take's own marks only (services/markerScope.ts).
  const filter = await markerFilterOf(recording._id);
  if (!filter) return [];
  const rows = await Marker.find(filter).sort({ atMs: 1 }).select('atMs label').lean<Array<{ atMs: number; label?: string }>>();
  return rows.map((m) => ({ atSec: m.atMs / 1000, ...(m.label ? { label: m.label } : {}) }));
}

function takeLength(recording: RecordingRef, transcriptSec: number, words: ITranscriptWord[]): number {
  return Math.max(recording.duration ?? 0, transcriptSec || 0, words.length ? words[words.length - 1].end : 0);
}

export type GenerateOutcome =
  | { ok: true; chapters: ChaptersView }
  | { ok: false; reason: 'no-recording' | 'no-transcript' | 'edited'; chapters?: ChaptersView };

/**
 * Write Cue's draft for a take. A list the owner has edited is left alone
 * unless `replaceEdited` is set (they asked for a fresh draft).
 */
export async function generateChaptersForRecording(recordingId: string, opts: { replaceEdited?: boolean } = {}): Promise<GenerateOutcome> {
  if (!mongoose.Types.ObjectId.isValid(recordingId)) return { ok: false, reason: 'no-recording' };
  const recording = await Recording.findById(recordingId).select('projectId tempRecordingId duration').lean<RecordingRef>();
  if (!recording) return { ok: false, reason: 'no-recording' };
  const existing = await ChapterSet.findOne({ recordingId });
  if (existing?.edited && !opts.replaceEdited) return { ok: false, reason: 'edited', chapters: view(existing) };
  const transcript = await Transcript.findOne({ recordingId }).select('words duration speakers language').lean<{ words: ITranscriptWord[]; duration: number; speakers?: SpeakerEntry[]; language?: string }>();
  if (!transcript) return { ok: false, reason: 'no-transcript' };
  const project = await Project.findById(recording.projectId).select('userId').lean<{ userId: unknown }>();
  if (!project?.userId) return { ok: false, reason: 'no-recording' };

  // Merged speakers are one voice to the chapter finder (a "new voice" never starts a chapter between them).
  const words = namedWords(transcript.words ?? [], transcript.speakers);
  const titler = titlerFor(String(project.userId), transcript.language);
  const made = await generateChapters(words, takeLength(recording, transcript.duration, words), await marksFor(recording), titler);
  const set = await ChapterSet.findOneAndUpdate(
    { recordingId },
    {
      $set: {
        userId: project.userId,
        status: made.skipped ?? 'ready',
        chapters: made.chapters.map((c) => ({ startSec: c.startSec, title: c.title, source: c.source, edited: false })),
        edited: false,
        generatorVersion: CHAPTER_GENERATOR_VERSION,
        titler: titler.name,
        generatedAt: new Date(),
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
  logger.info('Chapters generated', { recordingId, chapters: made.chapters.length, skipped: made.skipped });
  return { ok: true, chapters: view(set) };
}

/**
 * The chapters of a take. A take that has a transcript but no chapters yet
 * (recorded before chapters existed) gets its draft here, on first look.
 */
export async function getChapters(recordingId: string): Promise<ChaptersView> {
  const set = await ChapterSet.findOne({ recordingId });
  if (set) return view(set);
  // Staff "view as" reads make no draft; the person's own first look does.
  if (viewingAs()) return view(null);
  const made = await generateChaptersForRecording(recordingId);
  return made.chapters ?? view(null);
}

export type SaveOutcome = { ok: true; chapters: ChaptersView } | { ok: false; message: string };

/** Keep the list as the owner edited it. Chapters they did not touch keep their origin. */
export async function saveChapters(recording: RecordingRef, userId: string, input: unknown): Promise<SaveOutcome> {
  const recordingId = String(recording._id);
  const transcript = await Transcript.findOne({ recordingId }).select('words duration').lean<{ words: ITranscriptWord[]; duration: number }>();
  const words = transcript?.words ?? [];
  const checked = checkChapterEdits(input, takeLength(recording, transcript?.duration ?? 0, words), words);
  if (!checked.ok) return { ok: false, message: checked.message };

  const existing = await ChapterSet.findOne({ recordingId });
  const before = new Map((existing?.chapters ?? []).map((c) => [String(c._id), c]));
  const chapters = checked.chapters.map((c) => {
    const was = c.id ? before.get(c.id) : undefined;
    if (!was) return { startSec: c.startSec, title: c.title, source: 'manual' as const, edited: true };
    const changed = was.title !== c.title || Math.abs(was.startSec - c.startSec) > 0.001;
    return { _id: was._id, startSec: c.startSec, title: c.title, source: was.source, edited: Boolean(was.edited) || changed };
  });
  const set = await ChapterSet.findOneAndUpdate(
    { recordingId },
    {
      $set: { userId, status: 'ready', chapters, edited: true },
      $setOnInsert: { generatorVersion: CHAPTER_GENERATOR_VERSION, titler: 'manual', generatedAt: new Date() },
    },
    { upsert: true, new: true },
  );
  return { ok: true, chapters: view(set) };
}
