import { Request, Response } from 'express';
import { enqueueClean } from '../queues/cleanSoundQueue';
import { isStrength } from '../services/cleanSound/chain';
import { cleanStatus, requestClean, tracksById, type CleanTrack } from '../services/cleanSound/store';
import { ownedRecording } from '../services/editSource';
import { logger } from '../utils/logger';

/**
 * Sound clean-up copies for the editor (services/cleanSound/).
 *
 * GET  /api/tracks/clean-sound?ids=a,b&strength=light  where each track's copy stands
 * POST /api/tracks/clean-sound {ids, strength}           asks for the missing ones, then the same answer
 *
 * Answer: { strength, tracks: [{ trackId, status: none|queued|preparing|ready|error, progress }] }.
 * Only tracks of the caller's own takes are listed; others are left out.
 */

const MAX_TRACKS = 32;

function idsOf(raw: unknown): string[] | null {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : null;
  if (!list || list.length === 0 || list.length > MAX_TRACKS || !list.every((x) => typeof x === 'string')) return null;
  return Array.from(new Set(list as string[]));
}

async function ownedTracks(ids: string[], userId: string): Promise<CleanTrack[]> {
  const tracks = await tracksById(ids);
  const owned = new Map<string, boolean>();
  for (const t of tracks) {
    const rec = String(t.recordingId);
    if (!owned.has(rec)) owned.set(rec, Boolean(await ownedRecording(rec, userId)));
  }
  return tracks.filter((t) => owned.get(String(t.recordingId)));
}

async function handle(req: Request, res: Response, start: boolean): Promise<void> {
  const source = start ? (req.body as Record<string, unknown> | undefined) ?? {} : req.query;
  const ids = idsOf(source.ids);
  const strength = source.strength ?? 'light';
  if (!ids || !isStrength(strength)) {
    res.status(400).json({ success: false, message: `ids (1 to ${MAX_TRACKS}) and a strength (light, strong, a10..a100 or s10..s100) are needed` });
    return;
  }
  const tracks = await ownedTracks(ids, String(req.user?.userId));
  const views = start ? await requestClean(tracks, strength, (trackId) => enqueueClean(trackId, strength)) : await cleanStatus(tracks, strength);
  res.json({ success: true, strength, tracks: views });
}

export const getCleanSound = async (req: Request, res: Response): Promise<void> => {
  try { await handle(req, res, false); } catch (error) {
    logger.error('getCleanSound failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not read the clean sound state' });
  }
};

export const startCleanSound = async (req: Request, res: Response): Promise<void> => {
  try { await handle(req, res, true); } catch (error) {
    logger.error('startCleanSound failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not start cleaning the sound' });
  }
};
