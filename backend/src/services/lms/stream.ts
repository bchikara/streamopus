import { LmsPackage } from '../../models/LmsPackage';
import { getPresignedDownloadUrl } from '../r2Service';
import { exportVerdict, looksLikeToken, streamVerdict, tokenHashOf } from '../../utils/lmsRules';
import { sourceOfPackage } from './access';
import { holdOf } from '../trust/holds';

/**
 * The public end of a streamed package (GET /api/lms/stream/:token): the
 * player in the learner's LMS asks here, and gets a short signed link to the
 * file. Every ask checks again that the link is the package's, not revoked or
 * past its date, that the creator can still reach the video, that it is not
 * trashed or taken down, that neither the package's maker nor the video's
 * owner is suspended (services/trust/holds.ts, like every public resolver),
 * that it has not become private, and that it is still the same file. Anything else gets the same "no longer available" answer.
 */

/** How long the signed storage link the player is sent to works; the player asks again on reload. */
export const STREAM_LINK_SEC = 10 * 60;
const SEEN_EVERY_MS = 60 * 60_000;

export type StreamAnswer = { ok: true; url: string } | { ok: false };

export async function streamLink(token: unknown, now = new Date()): Promise<StreamAnswer> {
  if (!looksLikeToken(token)) return { ok: false };
  const row = await LmsPackage.findOne({ streamHash: tokenHashOf(token), status: 'ready', mode: 'streamed' }).select('+streamKey source exportId sessionId userId streamUntil revokedAt lastStreamAt');
  if (!row || row.revokedAt || !row.streamUntil || row.streamUntil <= now || !row.streamKey) return { ok: false };
  const found = await sourceOfPackage(row, String(row.userId), 'view');
  if (!found.ok || found.source.video.key !== row.streamKey) return { ok: false };
  // A suspended account's content stops on every public path; staff takedowns are already refused by the source.
  if ((await holdOf({ ownerId: row.userId })) || (await holdOf({ ownerId: found.source.ownerId }))) return { ok: false };
  if (!exportVerdict(found.source.privacy).ok || !streamVerdict(found.source.privacy).ok) return { ok: false };
  if (!row.lastStreamAt || now.getTime() - row.lastStreamAt.getTime() > SEEN_EVERY_MS) await LmsPackage.updateOne({ _id: row._id }, { $set: { lastStreamAt: now } });
  return { ok: true, url: await getPresignedDownloadUrl(row.streamKey, STREAM_LINK_SEC) };
}
