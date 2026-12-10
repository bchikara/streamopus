import type { Request, Response } from 'express';
import { ownedRecording } from '../services/editSource';
import { takeMusicRisk } from '../services/musicFilter';
import { enqueueMusicMute } from '../queues/musicMuteQueue';
import { Track } from '../models/Track';
import { cleanSoundMutes, type SoundMute } from '../utils/musicFilter';
import { logger } from '../utils/logger';

/**
 * Keep music out of recordings and clips (rec-music-filter, utils/musicFilter.ts):
 * what in a take may be music, and "Mute computer sound here".
 */

const userOf = (req: Request): string => String(req.user?.userId ?? '');

/** GET /api/recordings/:id/music: the warning line, whether to remind before publishing, and the stretches already muted. */
export async function getTakeMusic(req: Request, res: Response): Promise<void> {
  try {
    const rec = await ownedRecording(req.params.id, userOf(req), 'view');
    if (!rec) { res.status(404).json({ success: false, message: 'Recording not found' }); return; }
    const risk = await takeMusicRisk(String(rec._id));
    const muted = await Track.findOne({ recordingId: rec._id, sourceType: 'system-audio', type: 'audio', status: 'ready' }).select('soundMutes').lean<{ soundMutes?: Array<{ startSec: number; endSec: number }> }>();
    res.json({ success: true, music: { ...risk, mutes: muted?.soundMutes ?? [], canMute: risk.mixed && Boolean(muted) } });
  } catch (error) {
    logger.error('Take music read failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not read this take' });
  }
}

/** POST /api/recordings/:id/music/mute {mutes: [{startSec, endSec}]}: the full list of muted stretches (editors and up). */
export async function muteTakeComputerSound(req: Request, res: Response): Promise<void> {
  try {
    const rec = await ownedRecording(req.params.id, userOf(req), 'edit');
    if (!rec) { res.status(404).json({ success: false, message: 'Recording not found' }); return; }
    const risk = await takeMusicRisk(String(rec._id));
    const asked = cleanSoundMutes((req.body as { mutes?: unknown })?.mutes, risk.durationSec);
    if (typeof asked === 'string') { res.status(400).json({ success: false, message: asked }); return; }
    const target = await Track.findOne({ recordingId: rec._id, sourceType: 'system-audio', type: 'audio', status: 'ready' }).select('soundMutes').lean<{ soundMutes?: SoundMute[] }>();
    if (!target) { res.status(409).json({ success: false, code: 'no-computer-sound', message: 'This take has no computer sound to mute.' }); return; }
    // Muting changes the stored file, so a stretch once muted stays muted: the list only grows.
    const mutes = cleanSoundMutes([...(target.soundMutes ?? []), ...asked], risk.durationSec);
    if (typeof mutes === 'string') { res.status(400).json({ success: false, message: mutes }); return; }
    await enqueueMusicMute({ recordingId: String(rec._id), mutes });
    res.status(202).json({ success: true, mutes });
  } catch (error) {
    logger.error('Mute computer sound failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not mute the computer sound' });
  }
}
