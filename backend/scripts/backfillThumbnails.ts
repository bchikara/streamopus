/**
 * One-off backfill: generate a poster-frame thumbnail for every recording that
 * is missing one but has a video track stored in R2 (uploads/ or processed/).
 * Mirrors the audio-extraction worker's snapshot step. Idempotent: skips
 * recordings that already have a thumbnail. Audio-only recordings are skipped.
 *
 * Run:  cd backend && npx ts-node scripts/backfillThumbnails.ts
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { Recording } from '../src/models/Project';
import { Track } from '../src/models/Track';
import { AudioExtractionService } from '../src/services/audioExtractionService';
import { R2FileManager } from '../src/services/r2Service';
import { logger } from '../src/utils/logger';

async function main() {
  const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/opus';
  await mongoose.connect(uri);
  logger.info('Backfill: connected', { uri });

  const recordings = await Recording.find({
    $or: [{ thumbnail: { $exists: false } }, { thumbnail: null }],
  }).select('_id name').lean();

  let done = 0, skipped = 0, failed = 0;
  logger.info(`Backfill: ${recordings.length} recordings missing a thumbnail`);

  for (const rec of recordings) {
    const recId = String(rec._id);
    // Find a usable video track (R2 key) for this recording.
    const videoTrack = await Track.findOne({ recordingId: rec._id, type: 'video' })
      .select('s3Key').lean();
    const key = (videoTrack as { s3Key?: string } | null)?.s3Key;

    if (!key || (!key.startsWith('uploads/') && !key.startsWith('processed/'))) {
      skipped++;
      continue; // audio-only, embedded, or non-R2 — leave generated cover
    }

    let localVideoPath: string | null = null;
    let jpgPath: string | null = null;
    try {
      localVideoPath = await R2FileManager.downloadFromR2(key);
      jpgPath = await AudioExtractionService.generatePosterFrame(localVideoPath);
      if (!jpgPath) { failed++; logger.warn('Backfill: no frame', { recId, name: rec.name }); continue; }
      const { key: thumbKey } = await R2FileManager.uploadToR2(jpgPath, 'image');
      await Recording.findByIdAndUpdate(rec._id, { thumbnail: thumbKey });
      done++;
      logger.info(`Backfill ✓ ${done}`, { recId, name: rec.name, thumbKey });
    } catch (err) {
      failed++;
      logger.warn('Backfill: failed', { recId, name: rec.name, error: (err as Error).message });
    } finally {
      const fs = await import('fs');
      try { if (localVideoPath) await R2FileManager.deleteTempFile(localVideoPath); } catch { /* */ }
      try { if (jpgPath && fs.existsSync(jpgPath)) fs.unlinkSync(jpgPath); } catch { /* */ }
    }
  }

  logger.info('Backfill complete', { done, skipped, failed, total: recordings.length });
  await mongoose.disconnect();
  process.exit(0);
}

main().catch((e) => { logger.error('Backfill crashed', e as Error); process.exit(1); });
