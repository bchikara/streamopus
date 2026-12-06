import { randomBytes } from 'crypto';
import mongoose from 'mongoose';
import { Clip } from '../../models/Clip';
import type { ITranscriptWord } from '../../models/Transcript';
import { candidateForSpan } from '../clipDetectionService';
import type { DirectedCandidate } from './directed';

/**
 * Writes directed and selected clips as ordinary suggestions (the same
 * Keep / Skip / Preview / Publish as the automatic ones), each with the
 * reason it was picked (`Clip.direction`). Keyed like detection rows
 * (recording, start, end, version) under their own versions, so a run
 * repeated over the same take updates its rows instead of doubling them,
 * and a clip already kept or skipped keeps its status.
 */

export const DIRECTED_VERSION = 'directed-v1';
export const SELECTION_VERSION = 'selection-v1';
/** A selection can be a short quote or a long segment, never a whole show. */
export const SELECTION_LIMITS = { minSec: 3, maxSec: 600 } as const;

export type DirectedRow = DirectedCandidate & { reason?: string };

interface TakeRef { recordingId: string; projectId: mongoose.Types.ObjectId; ownerId: mongoose.Types.ObjectId }

/** A title from the best matched line, else the detector's. */
function titleOf(c: DirectedRow): string {
  const line = c.lines[0]?.text.replace(/^[^A-Za-z0-9$]+/, '').trim();
  if (!line) return c.title;
  const words = line.split(/\s+/);
  const t = words.length <= 10 ? line.replace(/[.,;:]$/, '') : `${words.slice(0, 10).join(' ')}…`;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function upsert(take: TakeRef, c: DirectedRow, version: string, direction: Record<string, unknown>, title: string) {
  return {
    updateOne: {
      filter: { recordingId: new mongoose.Types.ObjectId(take.recordingId), startSec: c.startSec, endSec: c.endSec, detectorVersion: version },
      update: {
        $set: { transcript: c.transcript, score: c.score, signals: c.signals, hostMarked: c.hostMarked, reasons: c.reasons, direction: { ...direction, at: new Date() }, ...(c.markSec !== undefined ? { markSec: c.markSec } : {}) },
        // A title the person changed is kept on a repeat run.
        $setOnInsert: { title, recordingId: new mongoose.Types.ObjectId(take.recordingId), projectId: take.projectId, userId: take.ownerId, startSec: c.startSec, endSec: c.endSec, detectorVersion: version, status: 'suggested' },
      },
      upsert: true,
    },
  };
}

/** Saves one run's clips in its order; returns their ids in that order. */
export async function saveClips(take: TakeRef, rows: DirectedRow[], run: { runId: string; prompt: string; source: 'ai' | 'keyword' }): Promise<string[]> {
  if (!rows.length) return [];
  const ops = rows.map((c) => upsert(take, c, DIRECTED_VERSION, {
    runId: run.runId, source: run.source, lines: c.lines.slice(0, 3).map((l) => ({ text: l.text.slice(0, 600), atSec: l.atSec })), terms: c.terms.slice(0, 6),
    ...(run.prompt ? { prompt: run.prompt } : {}), ...(c.relevance !== undefined ? { relevance: Math.round(c.relevance) } : {}), ...(c.reason ? { reason: c.reason.slice(0, 200) } : {}),
  }, titleOf(c)));
  await Clip.bulkWrite(ops, { ordered: false });
  const saved = await Clip.find({ 'direction.runId': run.runId }).select('_id startSec endSec').lean<Array<{ _id: mongoose.Types.ObjectId; startSec: number; endSec: number }>>();
  return rows.map((c) => saved.find((s) => s.startSec === c.startSec && s.endSec === c.endSec)).filter((s): s is NonNullable<typeof s> => Boolean(s)).map((s) => String(s._id));
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * The person's own selection of the transcript as a clip (Riverside's
 * "clip from transcript", Descript's selection): snapped to the words
 * inside it, scored and explained like any clip.
 */
export async function saveSelection(take: TakeRef & { words: ITranscriptWord[]; duration: number; marks: number[] }, body: unknown): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const b = (body && typeof body === 'object' ? body : {}) as { startSec?: unknown; endSec?: unknown; title?: unknown };
  const start = num(b.startSec);
  const end = num(b.endSec);
  if (start === null || end === null || start < 0 || end <= start) return { ok: false, message: 'Select some words first.' };
  const c = candidateForSpan(take.words, take.duration, start - 0.001, end + 0.001, take.marks);
  if (!c) return { ok: false, message: 'There are no words in that selection.' };
  const length = c.endSec - c.startSec;
  if (length < SELECTION_LIMITS.minSec) return { ok: false, message: `Select at least ${SELECTION_LIMITS.minSec} seconds of words.` };
  if (length > SELECTION_LIMITS.maxSec) return { ok: false, message: `A clip can be up to ${SELECTION_LIMITS.maxSec / 60} minutes. Select less.` };
  const title = typeof b.title === 'string' && b.title.trim() ? b.title.trim().slice(0, 120) : c.title;
  const row: DirectedRow = { ...c, lines: [], terms: [], rank: c.score };
  const direction = { runId: `sel-${randomBytes(6).toString('hex')}`, source: 'selection', lines: [{ text: c.transcript.slice(0, 240), atSec: c.startSec }], terms: [] };
  await Clip.bulkWrite([upsert(take, row, SELECTION_VERSION, direction, title)]);
  const saved = await Clip.findOne({ recordingId: take.recordingId, startSec: c.startSec, endSec: c.endSec, detectorVersion: SELECTION_VERSION }).select('_id').lean<{ _id: mongoose.Types.ObjectId }>();
  return saved ? { ok: true, id: String(saved._id) } : { ok: false, message: 'The clip was not saved. Try again.' };
}
