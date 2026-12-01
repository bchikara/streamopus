import { TWITCH_ALERT_SCOPES } from '../../social/oauth';

/**
 * Twitch for alert sources: the scopes the alerts purpose asks for (the
 * shared Twitch connect, services/social/oauth.ts PURPOSE_SCOPES.twitch.alerts)
 * and the Helix headers. Signing in, refreshing and revoking are the shared
 * social code's (one Twitch app, one redirect URI). Scopes are the least
 * EventSub needs: moderator:read:followers (channel.follow v2, the
 * broadcaster is their own moderator), channel:read:subscriptions
 * (subscribe, gift, resub message), bits:read (cheer); channel.raid needs none.
 * OWNER-CONFIRM: scopes as documented at dev.twitch.tv (eventsub subscription
 * types) on 2026-11-27.
 */

export const TWITCH_SCOPES = TWITCH_ALERT_SCOPES;

export interface TwitchCreds { clientId: string; clientSecret: string }

export const helixHeaders = (clientId: string, token: string): Record<string, string> => ({ authorization: `Bearer ${token}`, 'client-id': clientId });
