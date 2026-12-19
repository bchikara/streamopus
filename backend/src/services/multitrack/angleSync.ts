import fs from 'fs';
import os from 'os';
import path from 'path';
import { logger } from '../../utils/logger';
import { decodeForSync, rawReader } from './syncAudio';
import { measurePair, type SoundReader } from './syncMath';

/**
 * Sync by sound inside the editor (POST /api/edits/:id/angle-sync): where each camera file of an
 * edit's take sits against a reference file the person picked, from their sound, with the same engine
 * as a multitrack import (syncMath.ts: envelope cross-correlation, then GCC-PHAT windows, the waveform
 * when the envelopes are ambiguous). Nothing is rendered: the editor stores the answer as each
 * camera's offset (utils/camOffsets.ts) and the player and export read the file that much earlier.
 *
 * Run in the request, not on a queue: only the first ANALYZE_SEC of each file is decoded (16 kHz
 * mono, about 19 MB a file for ten minutes), straight from storage through a signed link, at most
 * MAX_SYNC_FILES files, and the measuring itself takes well under a second; so an answer comes back
 * in seconds to a minute, the dialog simply waits, and no job, worker or polling is needed. A decode
 * that hangs is stopped at DECODE_TIMEOUT_MS. Every pair is measured against the reference alone,
 * because the person chose it.
 */

export const ANALYZE_SEC = 10 * 60;
export const MAX_SYNC_FILES = 8;
const DECODE_TIMEOUT_MS = 3 * 60 * 1000;

/**
 * One file against the reference. `offsetSec`: where the file's 0 falls on the reference's clock (so
 * the picture plays that much later); `driftPpm`: how much faster its clock runs (not corrected: the
 * editor shows it).
 */
export interface AngleSyncResult { id: string; found: boolean; offsetSec: number; confidence: number; driftPpm: number; reason?: string }

const REASONS: Record<string, string> = {
  'no shared sound': 'Its sound does not match the reference.',
  'too little overlap': 'It overlaps the reference too little.',
  'the checks did not agree': 'The match was not clear enough.',
};

/** Each file placed on the reference's clock. */
export function placeOnReference(reference: SoundReader, files: ReadonlyArray<{ id: string; reader: SoundReader | null; reason?: string }>): AngleSyncResult[] {
  return files.map((f) => {
    if (!f.reader) return { id: f.id, found: false, offsetSec: 0, confidence: 0, driftPpm: 0, reason: f.reason ?? 'This file has no sound to sync by.' };
    const r = measurePair(reference, f.reader);
    if (!r.found) return { id: f.id, found: false, offsetSec: 0, confidence: 0, driftPpm: 0, reason: REASONS[r.reason ?? ''] ?? 'Its sound does not match the reference.' };
    return { id: f.id, found: true, offsetSec: Math.round(r.map.start * 1000) / 1000, confidence: Math.round(r.confidence * 100) / 100, driftPpm: r.driftPpm };
  });
}

export interface SyncInputFile { id: string; input: string }
export type AngleSyncAnswer = { ok: true; results: AngleSyncResult[] } | { ok: false; message: string };

type Decoded = SoundReader & { close(): void };

async function decode(dir: string, f: SyncInputFile, i: number): Promise<Decoded | null> {
  const raw = path.join(dir, `s${i}.raw`);
  try {
    await decodeForSync(f.input, raw, ANALYZE_SEC, DECODE_TIMEOUT_MS);
    const r = rawReader(raw);
    if (r.length === 0) { r.close(); return null; }
    return r;
  } catch (error) {
    logger.warn('angle sync: a file could not be decoded', { id: f.id, message: (error as Error).message });
    return null;
  }
}

/** Decodes the reference and the files (local paths or signed links) and places each on the reference. */
export async function syncAngleFiles(reference: SyncInputFile, files: ReadonlyArray<SyncInputFile>): Promise<AngleSyncAnswer> {
  if (files.length === 0 || files.length > MAX_SYNC_FILES) return { ok: false, message: `Pick 1 to ${MAX_SYNC_FILES} cameras to sync.` };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'angle-sync-'));
  const open: Decoded[] = [];
  try {
    const ref = await decode(dir, reference, 0);
    if (!ref) return { ok: false, message: 'The reference has no sound to sync by. Pick another one.' };
    open.push(ref);
    const readers = await Promise.all(files.map((f, i) => decode(dir, f, i + 1)));
    for (const r of readers) if (r) open.push(r);
    return { ok: true, results: placeOnReference(ref, files.map((f, i) => ({ id: f.id, reader: readers[i] }))) };
  } finally {
    for (const r of open) r.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
