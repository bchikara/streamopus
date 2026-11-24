import fs from 'fs';
import path from 'path';
import { env } from '../../config/env';
import { Track } from '../../models/Track';
import { makeSteadyCopy } from '../footage/steady';
import { storedSteady } from '../footage/store';
import type { SteadyStrength } from '../../utils/keepInFrame';
import { CancelledError } from './ffmpegRun';
import type { PreparedInput } from './inputs';
import { downloadTo, inputLink, storedSize } from './storage';

/**
 * Steady picture in exports: a tile whose picture asks for it (`Picture.steady`) reads the steadied copy
 * (services/footage/steady.ts) instead of the original. The copy the editor's preview played is used
 * when it is stored and current, so the file looks like the preview; otherwise the export makes the same
 * copy itself. The copy holds every frame of the original at its own time, so it cuts exactly the same.
 */

export interface SteadyEnv { workDir: string; signal: AbortSignal }
interface SteadyTile { trackId?: string; picture?: { steady?: SteadyStrength } }

async function oneCopy(trackId: string, strength: SteadyStrength, raw: PreparedInput, e: SteadyEnv): Promise<string> {
  const file = path.join(e.workDir, `steady_${trackId}_${strength}.mp4`);
  if (fs.existsSync(file)) return file;
  const track = await Track.findById(trackId).select('s3Key').lean<{ s3Key?: string }>();
  const key = track?.s3Key ? await storedSteady(trackId, track.s3Key, `steady-${strength}`) : null;
  if (key) {
    const size = await storedSize(key);
    if (size !== null && size > env.EXPORT_LOCAL_INPUT_MAX_MB * 1024 * 1024) return inputLink(key);
    await downloadTo(key, file, e.signal);
    return file;
  }
  const dir = path.join(e.workDir, `steady_${trackId}_${strength}`);
  fs.mkdirSync(dir, { recursive: true });
  try {
    const made = await makeSteadyCopy({ input: raw.input, strength, fps: raw.probe.video?.fps ?? 30, durationSec: raw.probe.durationSec, outDir: dir, signal: e.signal, workDir: e.workDir });
    fs.renameSync(made, file);
  } catch (error) {
    if (e.signal.aborted) throw new CancelledError();
    throw error;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return file;
}

/** The steadied file for each track drawn steadied (track id to path or link); empty when nothing asks for it. */
export async function steadyInputs(tiles: ReadonlyArray<SteadyTile>, inputs: Map<string, PreparedInput>, e: SteadyEnv): Promise<Map<string, string>> {
  const wanted = new Map<string, SteadyStrength>();
  for (const t of tiles) if (t.trackId && t.picture?.steady && inputs.has(t.trackId)) wanted.set(t.trackId, t.picture.steady);
  const out = new Map<string, string>();
  for (const [trackId, strength] of wanted) out.set(trackId, await oneCopy(trackId, strength, inputs.get(trackId) as PreparedInput, e));
  return out;
}
