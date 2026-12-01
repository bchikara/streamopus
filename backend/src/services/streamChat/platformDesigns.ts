import type { AdapterStatus, ChatAdapter } from './types';

/**
 * Cue's own watch page chat, and the designs for platforms not built yet.
 *
 * Watch page (built): an in-process adapter. Whatever serves the watch
 * page's audience chat (webinar mode, built on its own branch) calls
 * `pushCueChat(sessionId, ...)` (services/streamChat/registry.ts) and the
 * message joins the combined feed with the "Watch page" badge. Replies from
 * the panel go back the same way once the watch page chat exists; until
 * then replies are off with that reason.
 *
 * Facebook Live (design only, needs Meta app review):
 * - Connect a Page with `pages_read_engagement` + `pages_manage_engagement`
 *   (Facebook Login for Business), store the Page token sealed like the
 *   YouTube one (models/SocialAccount, platform 'facebook').
 * - Find the live video: GET /{page-id}/live_videos?broadcast_status=["LIVE"].
 * - Read comments: the Streaming Graph endpoint
 *   GET https://streaming-graph.facebook.com/{live-video-id}/live_comments
 *   (server-sent events, `comment_rate=ten_per_second`, fields
 *   from{name},message,created_time); reconnect with a growing wait.
 * - Reply: POST /{live-video-id}/comments {message} with the Page token.
 * - Rate limits are per Page (Business Use Case); count calls like quota.ts.
 * - Our stream goes out over RTMP with a key, so the live video must be
 *   matched by start time when the Page has more than one live.
 *
 * Kick (design only): Kick's public API (2025) gives chat over webhooks
 * (`chat.message.sent`, signed with Kick's public key) after an OAuth app
 * with `events:subscribe`; sending is POST /public/v1/chat with `chat:write`.
 * Webhooks need a public HTTPS address for the backend, which local dev does
 * not have; build it with the hosting work.
 */

const CUE_REPLY_OFF = 'Replies on the watch page are not available yet.';

export function cueAdapter(): ChatAdapter {
  const status: AdapterStatus = { platform: 'cue', state: 'connected', reason: '', canReply: false, replyReason: CUE_REPLY_OFF };
  return {
    platform: 'cue',
    start: (ctx) => { ctx.status(status); },
    stop: () => undefined,
    current: () => status,
    send: async () => ({ ok: false, message: CUE_REPLY_OFF }),
  };
}
