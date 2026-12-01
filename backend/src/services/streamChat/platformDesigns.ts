import { NO_MOD, type AdapterStatus, type ChatAdapter } from './types';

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
 * Facebook Live: built behind STREAM_CHAT_FACEBOOK (facebookAdapter.ts),
 * polling the Graph API, so it needs no public address; off until Meta App
 * Review grants the Page comment permissions.
 *
 * Kick (not available): Kick's public API (2025) gives chat only over
 * webhooks (`chat.message.sent`, signed with Kick's public key) after an
 * OAuth app with `events:subscribe`; there is no endpoint to read chat.
 * Webhooks need a public HTTPS address for the backend, which local dev does
 * not have and which could not be tested here; build it with the hosting
 * work. Sending would be POST /public/v1/chat with `chat:write`, banning
 * POST /public/v1/moderation/bans with `moderation:ban`.
 */

const CUE_REPLY_OFF = 'Replies on the watch page are not available yet.';
const CUE_MOD = 'Hide watch page messages here, or mute the attendee in the Attendees panel.';

/** The line Kick shows in the panel. */
export const KICK_REASON = 'Kick chat is not available yet: Kick only sends chat to a public web address, which this server does not have.';

export function cueAdapter(): ChatAdapter {
  const status: AdapterStatus = { platform: 'cue', state: 'connected', reason: '', canReply: false, replyReason: CUE_REPLY_OFF, mod: NO_MOD(CUE_MOD) };
  return {
    platform: 'cue',
    start: (ctx) => { ctx.status(status); },
    stop: () => undefined,
    current: () => status,
    send: async () => ({ ok: false, message: CUE_REPLY_OFF }),
  };
}
