import { Request, Response } from 'express';
import { enqueueEnhance } from '../queues/audioEnhanceQueue';
import { configured } from '../services/aiProviders';
import { isTarget } from '../services/audioEnhance/plan';
import { enhanceSummary, enhancedKey, requestEnhance } from '../services/audioEnhance/store';
import { ownedRecording } from '../services/editSource';
import { getPresignedDownloadUrl } from '../services/r2Service';
import { streamService } from '../services/streamService';
import { logger } from '../utils/logger';
import { comingSoon } from '../utils/comingSoon';

/**
 * Audio enhance for a take (services/audioEnhance/).
 *
 * GET  /api/recordings/:id/enhance-audio                    where each rendition stands
 * POST /api/recordings/:id/enhance-audio {target}           asks for one (podcast -16 LUFS or video -14 LUFS), then the same answer
 * GET  /api/recordings/:id/enhance-audio/:target/after      the enhanced preview (AAC, range requests)
 * GET  /api/recordings/:id/enhance-audio/:target/before     the original at the same loudness (AAC)
 * GET  /api/recordings/:id/enhance-audio/:target/download   302 to a signed link of the lossless master (FLAC)
 *
 * Answer: { success, canEnhance, voices, renditions: [{ target, lufs, status, progress, stale?, measured?, sizeBytes? }] }.
 * Anyone who can view the take's show reads it; asking needs edit rights. 503 `ai-unavailable` when no enhancer is set up.
 */

const LINK_SEC = 3600;
const id = (req: Request): string => String(req.params.id);
const userOf = (req: Request): string => String(req.user?.userId);

export const getEnhanceAudio = async (req: Request, res: Response): Promise<void> => {
  try {
    const recording = await ownedRecording(id(req), userOf(req), 'view');
    if (!recording) { res.status(404).json({ success: false, message: 'Recording not found' }); return; }
    res.json({ success: true, ...(await enhanceSummary(recording)) });
  } catch (error) {
    logger.error('getEnhanceAudio failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not read the enhanced audio' });
  }
};

export const startEnhanceAudio = async (req: Request, res: Response): Promise<void> => {
  try {
    const target = (req.body as Record<string, unknown> | undefined)?.target;
    if (!isTarget(target)) { res.status(400).json({ success: false, message: 'target must be podcast or video' }); return; }
    const recording = await ownedRecording(id(req), userOf(req), 'edit');
    if (!recording) { res.status(404).json({ success: false, message: 'Recording not found' }); return; }
    if (!configured('enhance')) { res.status(503).json({ success: false, code: 'ai-unavailable', message: comingSoon('Audio enhance') }); return; }
    const summary = await requestEnhance(recording, userOf(req), target, () => enqueueEnhance(String(recording._id), target));
    if (summary.voices === 0) { res.status(409).json({ success: false, code: 'no-audio', message: 'This take has no sound to enhance yet.' }); return; }
    res.json({ success: true, ...summary });
  } catch (error) {
    logger.error('startEnhanceAudio failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not start enhancing the audio' });
  }
};

export const getEnhancedFile = async (req: Request, res: Response): Promise<void> => {
  try {
    const { target, file } = req.params;
    if (!isTarget(target) || (file !== 'after' && file !== 'before' && file !== 'download')) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    const recording = await ownedRecording(id(req), userOf(req), 'view');
    if (!recording) { res.status(404).json({ success: false, message: 'Recording not found' }); return; }
    const key = await enhancedKey(id(req), target, file === 'download' ? 'master' : file);
    if (!key) { res.status(404).json({ success: false, message: 'No enhanced audio yet' }); return; }
    if (file === 'download') {
      const name = `${recording.name || 'Take'} (enhanced, ${target === 'podcast' ? '-16' : '-14'} LUFS).flac`;
      res.redirect(302, await getPresignedDownloadUrl(key, LINK_SEC, name));
      return;
    }
    await streamService.sendStoredFile(res, key, req.headers.range, 'audio/mp4');
  } catch (error) {
    logger.error('getEnhancedFile failed', error as Error);
    if (!res.headersSent) res.status(500).json({ success: false, message: 'Could not read the enhanced audio' });
  }
};
