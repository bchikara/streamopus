import { NO_MOD, notConnected, type AdapterStatus, type ChatAdapter } from './types';
import { comingSoon } from '../../utils/comingSoon';

/**
 * Cue's own watch page chat, and the designs for platforms not built yet.
 *
 * Watch page (built): the audience socket stores each line
 * (services/audience/attendees.ts postChat) and hands it to the session's
 * hub (cueBridge.ts, `sendCueEvent`), on whichever instance leads it, so the
 * line joins the combined feed with the "Watch page" badge. Hiding it in
 * either place hides it in both. The chip says connected only when this
 * session really has a watch page chat (`cueWireOf`): a webinar with the
 * view-only audience and its chat on, on a Cue that serves the audience
 * feed. Replies from the panel are off with that reason.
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

/** Whether this session's watch page chat reaches the hub. */
export type CueWire = 'wired' | 'no-watch-page' | 'chat-off' | 'soon';

export function cueWireOf(o: { feedConfigured: boolean; webinar: boolean; audienceOn: boolean; chatOn: boolean }): CueWire {
  if (!o.webinar || !o.audienceOn) return 'no-watch-page';
  if (!o.feedConfigured) return 'soon';
  return o.chatOn ? 'wired' : 'chat-off';
}

const CUE_REASON: Record<Exclude<CueWire, 'wired'>, string> = {
  'no-watch-page': 'This session has no watch page chat. Turn on the view-only audience in Registration to bring it here.',
  'chat-off': 'Chat is off on the watch page.',
  soon: comingSoon('The watch page audience'),
};

export function cueAdapter(wire: CueWire = 'wired'): ChatAdapter {
  if (wire !== 'wired') return notConnected('cue', CUE_REASON[wire]);
  const status: AdapterStatus = { platform: 'cue', state: 'connected', reason: '', canReply: false, replyReason: CUE_REPLY_OFF, mod: NO_MOD(CUE_MOD) };
  return {
    platform: 'cue',
    start: (ctx) => { ctx.status(status); },
    stop: () => undefined,
    current: () => status,
    send: async () => ({ ok: false, message: CUE_REPLY_OFF }),
  };
}
