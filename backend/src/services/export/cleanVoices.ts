import fs from 'fs';
import path from 'path';
import { Track } from '../../models/Track';
import { cleanStrengthFor } from '../cleanSound/chain';
import { makeCleanCopy } from '../cleanSound/make';
import { storedCopy } from '../cleanSound/store';
import type { EditDoc } from '../../utils/editSchema';
import { CancelledError } from './ffmpegRun';
import type { PreparedInput } from './inputs';
import { downloadTo } from './storage';

/**
 * Sound clean-up in exports: when the edit asks for it, each person's sound
 * is read from their cleaned copy (services/cleanSound/) instead of the
 * original. The copy the editor's preview played is used when it is stored
 * and current, so the file sounds like the preview; otherwise the export
 * makes the same copy itself from the original it already has. The copy is
 * lined up with the take and starts at its start, so it slices exactly like
 * the original.
 */

export interface CleanEnv { doc: EditDoc; workDir: string; signal: AbortSignal }

function asInput(trackId: string, file: string, durationSec: number): PreparedInput {
  return {
    trackId, input: file, local: true, sizeBytes: fs.statSync(file).size,
    probe: { durationSec, audio: { codec: 'flac', channels: 1, sampleRate: 48000, durationSec, leadSec: 0 } },
  };
}

/** The sound to slice for one person's track: the cleaned copy (noise removal or Studio sound) at the person's strength when the edit asks for it, else the original. */
export async function voiceInput(trackId: string, personId: string, inputs: Map<string, PreparedInput>, e: CleanEnv): Promise<PreparedInput> {
  const raw = inputs.get(trackId) as PreparedInput;
  if (!e.doc.audio.enhance) return raw;
  const strength = cleanStrengthFor(e.doc, personId);
  // Strength 0: this voice as recorded, no copy.
  if (!strength) return raw;
  const file = path.join(e.workDir, `clean_${trackId}_${strength}.flac`);
  const duration = raw.probe.durationSec;
  if (fs.existsSync(file)) return asInput(trackId, file, duration);
  const track = await Track.findById(trackId).select('s3Key').lean<{ s3Key?: string }>();
  const stored = track?.s3Key ? await storedCopy(trackId, track.s3Key, strength) : null;
  if (stored) {
    await downloadTo(stored.key, file, e.signal);
    return asInput(trackId, file, duration);
  }
  const dir = path.join(e.workDir, `clean_${trackId}_${strength}`);
  fs.mkdirSync(dir, { recursive: true });
  try {
    const made = await makeCleanCopy({
      input: raw.input, leadSec: raw.probe.audio?.leadSec ?? 0, durationSec: duration, strength, outDir: dir, preview: false, signal: e.signal, workDir: e.workDir,
    });
    fs.renameSync(made.flac, file);
  } catch (error) {
    if (e.signal.aborted) throw new CancelledError();
    throw error;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return asInput(trackId, file, duration);
}
