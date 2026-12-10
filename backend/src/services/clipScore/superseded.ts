import mongoose from 'mongoose';
import { Clip } from '../../models/Clip';
import { PublisherDraft } from '../../models/PublisherDraft';
import { SocialPost } from '../../models/SocialPost';
import { OLDER_DETECTOR_VERSIONS } from '../clipDetectionService';

/**
 * When detection runs again with a newer detector (new windows, so new rows
 * by the unique (recording, window, version) index), the older version's
 * suggestions would sit beside the new ones as near-duplicates. Remove the
 * ones nobody touched: still 'suggested', never trimmed, never AI-scored, never
 * drafted by the Publisher or posted. Kept, cut, skipped or used clips stay.
 * Returns how many were removed.
 */
export async function clearSuperseded(take: unknown): Promise<number> {
  const recordingId = new mongoose.Types.ObjectId(String(take));
  const old = await Clip.find({
    recordingId, detectorVersion: { $in: OLDER_DETECTOR_VERSIONS }, status: 'suggested',
    adjustedStartSec: { $exists: false }, adjustedEndSec: { $exists: false }, moment: { $exists: false },
  }).select('_id').lean<Array<{ _id: mongoose.Types.ObjectId }>>();
  if (!old.length) return 0;
  const ids = old.map((c) => c._id);
  const [drafted, posted] = await Promise.all([
    PublisherDraft.distinct('clipId', { clipId: { $in: ids } }),
    SocialPost.distinct('source.id', { 'source.kind': 'clip', 'source.id': { $in: ids } }),
  ]);
  const used = new Set([...drafted, ...posted].map(String));
  const free = ids.filter((id) => !used.has(String(id)));
  if (!free.length) return 0;
  const r = await Clip.deleteMany({ _id: { $in: free }, status: 'suggested' });
  return r.deletedCount ?? 0;
}
