import mongoose from 'mongoose';
import { Export } from '../../models/Project';
import { Transcript } from '../../models/Transcript';
import { SocialPost, type ISocialPost } from '../../models/SocialPost';
import type { ISocialAccount } from '../../models/SocialAccount';
import { languageName } from '../../utils/languages/catalog';
import { logger } from '../../utils/logger';
import { socialConfig } from './config';
import { captionLanguages, captionNote, captionTracks, type CaptionTrack, type ExportForCaptions, type TranscriptForCaptions } from './captionTracks';
import { canAfford, pacificDay } from './quota';
import { mongoQuotaStore } from './quotaStore';
import { isShort, type PublishSource } from './sources';
import { withToken, type TokenDeps } from './tokens';
import { SocialError, type Http } from './types';
import { insertCaption, YT_UNITS } from './youtubeApi';

/**
 * Captions for a long video sent to YouTube: after the upload (and the
 * thumbnail), one captions.insert per language the person picked in the
 * composer, from the take's transcript and its translations
 * (captionTracks.ts). Each call costs 400 units and is counted in the same
 * Pacific-day ledger as the upload (`youtube:<day>`) and on the post
 * (`quotaUnits`). The video is already on YouTube by now, so nothing here
 * fails the post: a language that cannot be made, a day without units left,
 * or a refusal is a note on the post, the way a thumbnail refusal is.
 */

type Id = mongoose.Types.ObjectId;

async function transcriptOf(recordingId: Id): Promise<TranscriptForCaptions | null> {
  return Transcript.findOne({ recordingId }).select('language words speakers translations.language translations.lines').lean<TranscriptForCaptions>();
}

/** The languages the composer offers for this source: none for a clip or a Short. */
export async function captionChoices(src: PublishSource): Promise<Array<{ language: string; name: string; original: boolean }>> {
  if (src.kind !== 'export' || isShort(src)) return [];
  const t = await Transcript.findOne({ recordingId: src.recordingId }).select('language translations.language translations.lines.start').slice('words', 1)
    .lean<TranscriptForCaptions>();
  return captionLanguages(t).map((c) => ({ ...c, name: languageName(c.language) }));
}


export interface CaptionDeps { http: Http; tokens: TokenDeps }

/** Sends each asked caption track; returns the note for the post (null when every track went up). */
export async function sendCaptions(post: ISocialPost, acc: ISocialAccount, src: PublishSource, videoId: string, deps: CaptionDeps): Promise<string | null> {
  const asked = (post.youtube as { captions?: string[] } | undefined)?.captions ?? [];
  if (!asked.length || src.kind !== 'export') return null;
  const exp = await Export.findById(src.id).select('doc range durationSec subtitles +subtitleCues').lean<ExportForCaptions>();
  const { tracks, missing } = captionTracks(await transcriptOf(src.recordingId), exp ?? {}, asked);
  const sent: string[] = [];
  const failed: string[] = [];
  let outOfQuota = false;
  for (const track of tracks) {
    const r = outOfQuota ? 'quota' : await sendOne(post, acc, videoId, track, deps);
    if (r === 'sent') sent.push(track.language); else failed.push(track.language);
    if (r === 'quota') outOfQuota = true;
  }
  return captionNote(sent, failed, missing, outOfQuota);
}

/** One captions.insert: charged when it went out and YouTube did not say the quota is gone. */
async function sendOne(post: ISocialPost, acc: ISocialAccount, videoId: string, track: CaptionTrack, deps: CaptionDeps): Promise<'sent' | 'quota' | 'failed'> {
  const cfg = socialConfig().youtube;
  if (!(await canAfford(mongoQuotaStore, cfg.dailyQuota, YT_UNITS.captions)).ok) return 'quota';
  try {
    await withToken(acc, deps.tokens, (t) => insertCaption(deps.http, t, { videoId, language: track.language, name: track.original ? '' : 'Translation', srt: track.srt }));
    await chargeCaption(post._id);
    return 'sent';
  } catch (error) {
    if (error instanceof SocialError && error.kind === 'quota') { await mongoQuotaStore.exhaust(pacificDay(Date.now()), cfg.dailyQuota); return 'quota'; }
    await chargeCaption(post._id);
    logger.warn('YouTube caption track refused', { postId: String(post._id), language: track.language, message: (error as Error).message });
    return 'failed';
  }
}

async function chargeCaption(postId: unknown): Promise<void> {
  await mongoQuotaStore.add(pacificDay(Date.now()), YT_UNITS.captions);
  await SocialPost.updateOne({ _id: postId }, { $inc: { quotaUnits: YT_UNITS.captions } });
}
