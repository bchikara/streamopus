import mongoose from 'mongoose';
import { QuoteCard } from '../../models/QuoteCard';
import { getSmallObject } from '../r2Service';
import { zipStore } from '../../utils/zipStore';
import { packEntries, type PackCard } from './packEntries';
import { listDrafts } from './repurposeService';

/**
 * "Download pack" on a take's written drafts (tracker ux-bulk-quick-wins):
 * one ZIP with every written draft as Markdown and the caller's quote cards
 * of the take as PNG (Frame.io's "download all", Castmagic's export). Files
 * stay as they are (no compression: PNGs are compressed already). Names are
 * built by packEntries.ts (pure, checked by __checks__/repurpose-pack.check.ts).
 */

export const PACK_MAX_CARDS = 20;
const CARD_MAX_BYTES = 15 * 1024 * 1024;

/** Reads the drafts and the caller's drawn cards of the take; null when there is nothing to put in it. */
export async function buildPack(recordingId: string, userId: string): Promise<{ zip: Buffer; files: number; cardsMissing: number } | null> {
  const drafts = await listDrafts(recordingId);
  const rows = await QuoteCard.find({ recordingId: new mongoose.Types.ObjectId(recordingId), userId: new mongoose.Types.ObjectId(userId), 'png.s3Key': { $exists: true } })
    .sort({ createdAt: -1 }).limit(PACK_MAX_CARDS).select('text png').lean<Array<{ text: string; png: { s3Key: string; width: number; height: number } }>>();
  const cards: PackCard[] = [];
  let cardsMissing = 0;
  for (const r of rows) {
    const png = await getSmallObject(r.png.s3Key, CARD_MAX_BYTES);
    if (png) cards.push({ text: r.text, width: r.png.width, height: r.png.height, png }); else cardsMissing++;
  }
  const entries = packEntries(drafts, cards);
  if (!entries.length) return null;
  return { zip: zipStore(entries), files: entries.length, cardsMissing };
}
