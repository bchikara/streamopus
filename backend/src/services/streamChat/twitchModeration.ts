import { HELIX } from '../social/twitchApi';
import type { Http } from '../social/types';
import { NO_MOD, type ModAbility, type ModAction, type ModResult, type StreamChatMessage } from './types';
import type { TwitchModerator } from './twitchAdapter';

/**
 * Twitch moderation over Helix as the broadcaster (Twitch mod view's three
 * actions): Delete Chat Messages (DELETE /moderation/chat, scope
 * moderator:manage:chat_messages), Ban User with a duration for a timeout or
 * without one for a ban (POST /moderation/bans, moderator:manage:banned_users).
 * The token is the workspace's connected Twitch account, asked for these
 * scopes with the 'moderate' connect purpose (social/oauth.ts); it must be
 * the channel whose chat is read, since the broadcaster moderates their own
 * chat. OWNER-CONFIRM: endpoints and scopes per dev.twitch.tv/docs/api/reference on 2026-12-01.
 */

/** Twitch allows 1 s to 14 days. */
export const MAX_TIMEOUT_S = 1_209_600;

export interface TwitchModDeps {
  http: Http;
  clientId: string;
  /** The broadcaster's user id (the connected account's externalId). */
  broadcasterId: string;
  token: () => Promise<string>;
}

export const twitchModAll: ModAbility = { delete: true, timeout: true, ban: true, reason: '' };

function failure(status: number, action: ModAction): string {
  if (status === 401) return 'Twitch asked Cue to sign in again. Reconnect Twitch in Settings.';
  if (status === 403) return 'Twitch refused: allow moderation for your Twitch account.';
  if (status === 404) return action === 'delete' ? 'Twitch no longer has that message (messages older than 6 hours cannot be deleted).' : 'Twitch does not know that viewer.';
  if (status === 400) return action === 'delete' ? 'Twitch cannot delete that message (the broadcaster\'s and moderators\' cannot be).' : 'Twitch cannot do that to this viewer (already banned, or a moderator).';
  if (status === 429) return 'Twitch is limiting requests. Try again in a moment.';
  return 'Twitch did not take it. Try again.';
}

/** A moderator that calls Helix. */
export function twitchModerator(deps: TwitchModDeps): TwitchModerator {
  return {
    ability: twitchModAll,
    async run(m: StreamChatMessage, action: ModAction, seconds = 300): Promise<ModResult> {
      const q = new URLSearchParams({ broadcaster_id: deps.broadcasterId, moderator_id: deps.broadcasterId });
      const headers = { authorization: `Bearer ${await deps.token()}`, 'client-id': deps.clientId };
      let res: Response;
      try {
        if (action === 'delete') {
          if (!m.externalId) return { ok: false, message: 'Twitch did not give this message an id to delete.' };
          q.set('message_id', m.externalId);
          res = await deps.http(`${HELIX}/moderation/chat?${q.toString()}`, { method: 'DELETE', headers });
        } else {
          if (!m.authorId) return { ok: false, message: 'Twitch did not say who sent this message.' };
          const data = { user_id: m.authorId, reason: 'Moderated from Cue', ...(action === 'timeout' ? { duration: Math.min(MAX_TIMEOUT_S, Math.max(1, Math.round(seconds))) } : {}) };
          res = await deps.http(`${HELIX}/moderation/bans?${q.toString()}`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ data }) });
        }
      } catch {
        return { ok: false, message: 'Twitch did not answer. Try again in a moment.' };
      }
      return res.status === 200 || res.status === 204 ? { ok: true } : { ok: false, message: failure(res.status, action) };
    },
  };
}

/** No moderation, with why and (when permission is what is missing) the account to ask. */
export function twitchModOff(reason: string, allow: boolean): TwitchModerator {
  return {
    ability: { ...NO_MOD(reason), ...(allow ? { allow: { platform: 'twitch' as const } } : {}) },
    run: async () => ({ ok: false, message: reason }),
  };
}
