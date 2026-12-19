import type { FilterQuery } from 'mongoose';
import { QuoteCard, type IQuoteCard } from '../models/QuoteCard';
import { deleteObject } from './r2Service';
import { logger } from '../utils/logger';

/**
 * Quote cards and their stored PNG and short video. A card's picture can
 * carry the speaker's profile photo, so cards go with their recording
 * (services/recordingPurge.ts), with the account (services/accountDeletion.ts)
 * and one at a time (controllers/quoteCardController.ts).
 */
export async function purgeQuoteCards(filter: FilterQuery<IQuoteCard>): Promise<{ cards: number; failed: number }> {
  const cards = await QuoteCard.find(filter).select('png.s3Key video.file.s3Key')
    .lean<Array<{ _id: unknown; png?: { s3Key?: string }; video?: { file?: { s3Key?: string } } }>>();
  if (!cards.length) return { cards: 0, failed: 0 };
  let failed = 0;
  for (const c of cards) {
    for (const key of [c.png?.s3Key, c.video?.file?.s3Key]) {
      if (key && !(await deleteObject(key))) {
        failed++;
        logger.warn('Quote card file not deleted', { key });
      }
    }
  }
  await QuoteCard.deleteMany({ _id: { $in: cards.map((c) => c._id) } });
  return { cards: cards.length, failed };
}
