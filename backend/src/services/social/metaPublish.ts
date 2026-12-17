import { GRAPH, GRAPH_VIDEO, RUPLOAD, graph } from './metaGraph';
import { asNumber, asRecord, asString, SocialError, type Http } from './types';

/**
 * Instagram and Facebook Page publishing over the Graph API. Meta pulls the
 * file itself from a short-lived signed storage link (mediaUrl.ts), so
 * nothing is streamed from Cue.
 *
 * Instagram (developers.facebook.com/docs/instagram-platform/content-publishing):
 * 1. POST /{ig-user-id}/media {media_type: REELS, video_url, caption,
 *    share_to_feed} -> a container id. Every Instagram video is a Reel now;
 *    share_to_feed also puts it in the profile grid and the main feed.
 * 2. GET /{container-id}?fields=status_code,status until FINISHED
 *    (IN_PROGRESS while Instagram downloads and processes; ERROR, EXPIRED
 *    after 24 hours, PUBLISHED once done).
 * 3. POST /{ig-user-id}/media_publish {creation_id} -> the media id, then its
 *    permalink. /{ig-user-id}/content_publishing_limit says how many posts
 *    the account has left in the rolling 24 hours.
 *
 * Facebook Page:
 * - video (feed): POST graph-video /{page-id}/videos {file_url, title,
 *   description} -> video id;
 * - reel: POST /{page-id}/video_reels {upload_phase: start} -> video id and
 *   upload address; POST rupload /{video-id} with header file_url; POST
 *   /{page-id}/video_reels {upload_phase: finish, video_state: PUBLISHED}.
 * - status: GET /{video-id}?fields=status,permalink_url.
 */

const ig = (id: string, path = ''): string => `${GRAPH}/${encodeURIComponent(id)}${path}`;

/** `aiGenerated`: is_ai_generated on the container, Instagram's "AI info" label (aiDisclosure.ts). */
/** `paidPartnership`: is_paid_partnership, Instagram's "Paid partnership" label with no brand named (paidPartnership.ts). */
export interface IgReel { videoUrl: string; caption: string; shareToFeed: boolean; thumbOffsetMs?: number; aiGenerated?: boolean; paidPartnership?: boolean }

export async function igCreateContainer(http: Http, token: string, igUserId: string, x: IgReel): Promise<string> {
  const form: Record<string, string> = { media_type: 'REELS', video_url: x.videoUrl, caption: x.caption, share_to_feed: String(x.shareToFeed) };
  if (x.thumbOffsetMs !== undefined && x.thumbOffsetMs >= 0) form.thumb_offset = String(Math.round(x.thumbOffsetMs));
  if (x.aiGenerated) form.is_ai_generated = 'true';
  if (x.paidPartnership) form.is_paid_partnership = 'true';
  const r = await graph(http, ig(igUserId, '/media'), { token, form });
  const id = asString(r.body.id);
  if (!id) throw new SocialError('transient', 'Instagram did not start the upload. Cue will try again.');
  return id;
}

export type IgContainer =
  | { state: 'processing' }
  | { state: 'ready' }
  | { state: 'published' }
  | { state: 'failed'; message: string };

export async function igContainerStatus(http: Http, token: string, containerId: string): Promise<IgContainer> {
  const r = await graph(http, ig(containerId, '?fields=status_code,status'), { token });
  const code = asString(r.body.status_code);
  if (code === 'FINISHED') return { state: 'ready' };
  if (code === 'PUBLISHED') return { state: 'published' };
  if (code === 'EXPIRED') return { state: 'failed', message: 'Instagram\'s upload window (24 hours) ran out before it was posted. Press Try again.' };
  if (code === 'ERROR') {
    const said = asString(r.body.status);
    return { state: 'failed', message: said ? `Instagram could not process the video: ${said}` : 'Instagram could not process the video. Check it is an MP4 between 3 seconds and 15 minutes.' };
  }
  return { state: 'processing' };
}

/** Publishes a FINISHED container; returns the Instagram media id. */
export async function igPublish(http: Http, token: string, igUserId: string, containerId: string): Promise<string> {
  const r = await graph(http, ig(igUserId, '/media_publish'), { token, form: { creation_id: containerId } });
  const id = asString(r.body.id);
  if (!id) throw new SocialError('transient', 'Instagram did not confirm the post. Cue will check again.');
  return id;
}

export async function igPermalink(http: Http, token: string, mediaId: string): Promise<string | undefined> {
  try {
    const r = await graph(http, ig(mediaId, '?fields=permalink'), { token });
    return asString(r.body.permalink) || undefined;
  } catch {
    return undefined;
  }
}

/** Posts used and allowed in the rolling 24 hours for this Instagram account. */
export async function igPublishingLimit(http: Http, token: string, igUserId: string): Promise<{ used: number; total: number }> {
  const r = await graph(http, ig(igUserId, '/content_publishing_limit?fields=config,quota_usage'), { token });
  const row = asRecord(Array.isArray(r.body.data) ? r.body.data[0] : undefined);
  return { used: asNumber(row.quota_usage), total: asNumber(asRecord(row.config).quota_total) };
}

export interface FbVideo { fileUrl: string; title: string; description: string }

/** A Page feed video: Meta fetches the file from `fileUrl`. */
export async function fbVideoFromUrl(http: Http, token: string, pageId: string, x: FbVideo): Promise<string> {
  const form: Record<string, string> = { file_url: x.fileUrl, description: x.description, published: 'true' };
  if (x.title) form.title = x.title;
  const r = await graph(http, `${GRAPH_VIDEO}/${encodeURIComponent(pageId)}/videos`, { token, form });
  const id = asString(r.body.id);
  if (!id) throw new SocialError('transient', 'Facebook did not start the upload. Cue will try again.');
  return id;
}

/** A Page reel in three calls: start, hosted-file upload, finish (published). Returns the video id. */
export async function fbReel(http: Http, token: string, pageId: string, x: { fileUrl: string; description: string; aiGenerated?: boolean }): Promise<string> {
  const reels = `${GRAPH}/${encodeURIComponent(pageId)}/video_reels`;
  const start = await graph(http, reels, { token, json: { upload_phase: 'start' } });
  const videoId = asString(start.body.video_id);
  if (!videoId) throw new SocialError('transient', 'Facebook did not start the reel. Cue will try again.');
  const up = await graph(http, asString(start.body.upload_url) || `${RUPLOAD}/${encodeURIComponent(videoId)}`, {
    method: 'POST', headers: { authorization: `OAuth ${token}`, file_url: x.fileUrl },
  });
  if (up.body.success !== true) throw new SocialError('transient', 'Facebook did not take the reel file. Cue will try again.');
  const q = new URLSearchParams({ upload_phase: 'finish', video_id: videoId, video_state: 'PUBLISHED', description: x.description });
  // The Reels finish call takes is_ai_generated (Reels Publishing API, step 3); the feed /videos call has no such field.
  if (x.aiGenerated) q.set('is_ai_generated', 'true');
  const fin = await graph(http, `${reels}?${q.toString()}`, { token, method: 'POST' });
  if (fin.body.success !== true) throw new SocialError('transient', 'Facebook did not finish the reel. Cue will try again.');
  return videoId;
}

export type FbStatus = { state: 'processing' } | { state: 'published'; url?: string } | { state: 'failed'; message: string };

const phaseStatus = (s: Record<string, unknown>, phase: string): string => asString(asRecord(s[phase]).status);

export async function fbVideoStatus(http: Http, token: string, videoId: string): Promise<FbStatus> {
  const r = await graph(http, `${GRAPH}/${encodeURIComponent(videoId)}?fields=status,permalink_url`, { token });
  const s = asRecord(r.body.status);
  const video = asString(s.video_status);
  const phases = ['uploading_phase', 'processing_phase', 'publishing_phase'].map((p) => phaseStatus(s, p));
  if (video === 'error' || phases.includes('error')) {
    const err = asString(asRecord(asRecord(s.processing_phase).error).message);
    return { state: 'failed', message: err ? `Facebook could not process the video: ${err}` : 'Facebook could not process the video.' };
  }
  const publishing = phases[2];
  if (video === 'ready' && (!publishing || publishing === 'complete')) {
    const link = asString(r.body.permalink_url);
    return { state: 'published', url: link ? (link.startsWith('http') ? link : `https://www.facebook.com${link}`) : undefined };
  }
  return { state: 'processing' };
}
