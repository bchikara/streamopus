import { Request, Response } from 'express';
import { enqueueFootage } from '../queues/footageQueue';
import { footageStatus, isFootageKind, requestFootage, storedSubject, tracksById, type FootageTrack } from '../services/footage/store';
import { ownedRecording } from '../services/editSource';
import { logger } from '../utils/logger';

/**
 * Steady picture and Keep in frame for the editor (services/footage/).
 *
 * GET  /api/tracks/footage?ids=a,b&kind=steady-light|steady-strong|subject  where each track's job stands
 * POST /api/tracks/footage {ids, kind}                                         asks for the missing ones, then the same answer
 * GET  /api/tracks/:id/subject                                                 the subject samples once made
 *
 * Answer: { kind, tracks: [{ trackId, status: none|queued|preparing|ready|error, progress, error? }] }.
 * Only tracks of the caller's own takes are listed; others are left out.
 */

const MAX_TRACKS = 32;

function idsOf(raw: unknown): string[] | null {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : null;
  if (!list || list.length === 0 || list.length > MAX_TRACKS || !list.every((x) => typeof x === 'string')) return null;
  return Array.from(new Set(list as string[]));
}

async function ownedTracks(ids: string[], userId: string): Promise<FootageTrack[]> {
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
  const kind = source.kind;
  if (!ids || !isFootageKind(kind)) {
    res.status(400).json({ success: false, message: `ids (1 to ${MAX_TRACKS}) and kind steady-light, steady-strong or subject are needed` });
    return;
  }
  const tracks = await ownedTracks(ids, String(req.user?.userId));
  const views = start ? await requestFootage(tracks, kind, (trackId) => enqueueFootage(trackId, kind)) : await footageStatus(tracks, kind);
  res.json({ success: true, kind, tracks: views });
}

export const getFootage = async (req: Request, res: Response): Promise<void> => {
  try { await handle(req, res, false); } catch (error) {
    logger.error('getFootage failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not read where the footage stands' });
  }
};

export const startFootage = async (req: Request, res: Response): Promise<void> => {
  try { await handle(req, res, true); } catch (error) {
    logger.error('startFootage failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not start preparing the footage' });
  }
};

export const getSubject = async (req: Request, res: Response): Promise<void> => {
  try {
    const [track] = await ownedTracks([String(req.params.id)], String(req.user?.userId));
    const made = track ? await storedSubject(track) : null;
    if (!made) { res.status(404).json({ success: false, message: 'Not made yet' }); return; }
    res.json({ success: true, fps: made.fps, samples: made.samples });
  } catch (error) {
    logger.error('getSubject failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not read where the person is' });
  }
};
