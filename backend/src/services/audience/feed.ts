import { randomBytes } from 'crypto';
import mongoose from 'mongoose';
import { env } from '../../config/env';
import Webinar, { IWebinar } from '../../models/Webinar';
import { audienceOf, audiencePlayer, audiencePushUrl, type AudienceSettings } from '../../utils/audienceRules';
import { withPublishLogin } from '../../utils/mediaPublish';

/**
 * The view-only audience's feed: the same composed program the stream
 * destinations get (the program egress, Cue's renderer), also pushed to Cue's
 * own media server under the webinar's secret key and played on the watch
 * page over low-latency HLS. One encode, any number of watchers: they load
 * HLS segments, never the video room. Off until AUDIENCE_RTMP_URL and
 * AUDIENCE_HLS_URL are set (locally the MediaMTX `cue-rtmp`, like the private
 * test stream).
 */

export const audienceFeedConfigured = (): boolean => Boolean(env.AUDIENCE_RTMP_URL && env.AUDIENCE_HLS_URL);

/** A feed address the stream lists and health checks can tell apart from real destinations. */
export const isAudienceUrl = (url: string): boolean => Boolean(env.AUDIENCE_RTMP_URL) && url.startsWith(env.AUDIENCE_RTMP_URL);

export const audienceSettingsOf = (w: Pick<IWebinar, 'audience'> | null | undefined): AudienceSettings => audienceOf(w?.audience);

/**
 * The webinar's feed key. Webinars made before this feature have none
 * stored (a schema default is not saved on read), so the first ask stores one,
 * once: a concurrent ask reads the winner's.
 */
export async function streamKeyOf(webinarId: unknown): Promise<string> {
  const id = String(webinarId);
  if (!mongoose.Types.ObjectId.isValid(id)) return '';
  const raw = await Webinar.collection.findOne({ _id: new mongoose.Types.ObjectId(id) }, { projection: { 'audience.streamKey': 1 } });
  const stored = (raw as { audience?: { streamKey?: unknown } } | null)?.audience?.streamKey;
  if (typeof stored === 'string' && stored) return stored;
  await Webinar.collection.updateOne(
    { _id: new mongoose.Types.ObjectId(id), 'audience.streamKey': { $exists: false } },
    { $set: { 'audience.streamKey': randomBytes(18).toString('base64url') } },
  );
  const again = await Webinar.collection.findOne({ _id: new mongoose.Types.ObjectId(id) }, { projection: { 'audience.streamKey': 1 } });
  const key = (again as { audience?: { streamKey?: unknown } } | null)?.audience?.streamKey;
  return typeof key === 'string' ? key : '';
}

/** Where the program egress of this session also sends, or null (no webinar, mode off, server not set up). */
export async function audiencePushFor(sessionId: string): Promise<string | null> {
  if (!audienceFeedConfigured() || !mongoose.Types.ObjectId.isValid(sessionId)) return null;
  const w = await Webinar.findOne({ sessionId }).select('audience');
  if (!w || !audienceSettingsOf(w).enabled) return null;
  const url = audiencePushUrl(env.AUDIENCE_RTMP_URL, await streamKeyOf(w._id));
  // The media server's publish account; the path key alone (known to every watcher) cannot push.
  return url ? withPublishLogin(url, env.MEDIA_PUBLISH_USER, env.MEDIA_PUBLISH_PASS) : null;
}

/** The player address for an admitted watcher. */
export async function audiencePlayerFor(webinarId: unknown): Promise<{ src: string; script: string } | null> {
  if (!audienceFeedConfigured()) return null;
  return audiencePlayer(env.AUDIENCE_HLS_URL, await streamKeyOf(webinarId));
}
