import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Track } from '../models/Track';
import { ownedRecording } from '../services/editSource';
import { peaksFor, type PeaksTrack } from '../services/trackPeaks';
import { parsePer } from '../utils/peaks';
import { logger } from '../utils/logger';

/**
 * GET /api/tracks/:id/peaks?per=<10|20|50|100>: a track's detailed waveform
 * for the editor's timeline (owner only), `per` peaks per second, each 0..1.
 * 202 {status:'preparing'} while a long track is still being read: ask again.
 */
export const getTrackPeaks = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id;
    const per = parsePer(req.query.per);
    if (!per) { res.status(400).json({ success: false, message: 'per must be 10, 20, 50 or 100' }); return; }
    const track = typeof id === 'string' && mongoose.Types.ObjectId.isValid(id)
      ? await Track.findById(id).select('recordingId s3Key format status duration').lean<PeaksTrack & { status: string; duration?: number }>()
      : null;
    if (!track || !(await ownedRecording(String(track.recordingId), String(req.user?.userId)))) {
      res.status(404).json({ success: false, message: 'Not found' });
      return;
    }
    if (track.status === 'processing') { res.status(202).json({ success: true, status: 'preparing' }); return; }

    const result = await peaksFor(track, per);
    if (result.status === 'ready') {
      // A track's file does not change, so its waveform can be kept by the browser.
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.json({ success: true, per, duration: result.duration, peaks: result.peaks });
    } else if (result.status === 'preparing') {
      res.status(202).json({ success: true, status: 'preparing' });
    } else if (result.status === 'none') {
      res.json({ success: true, per, duration: track.duration ?? 0, peaks: [], noSound: true });
    } else {
      res.status(500).json({ success: false, message: 'Could not read this track\'s sound' });
    }
  } catch (error) {
    logger.error('getTrackPeaks failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the waveform' });
  }
};
