import mongoose from 'mongoose';
import { env } from '../../config/env';
import Session from '../../models/Session';
import Setup from '../../models/Setup';
import Brand from '../../models/Brand';
import { SocialAccount } from '../../models/SocialAccount';
import { personalWorkspace } from '../workspaceAccess';
import { accessToken } from '../social/tokens';
import { tokenDepsFor } from '../social/accounts';
import { mongoQuotaStore } from '../social/quotaStore';
import { uploadCost } from '../social/quota';
import { grants } from '../social/oauth';
import { socialConfig } from '../social/config';
import { normalizeHandle } from '../../utils/socialHandles';
import { logger } from '../../utils/logger';
import { YoutubeChatAdapter } from './youtubeAdapter';
import { subscribeYoutubeChat } from '../youtubeChat/wiring';
import { TwitchChatAdapter, type TwitchModerator } from './twitchAdapter';
import { twitchModerator, twitchModOff } from './twitchModeration';
import { FacebookChatAdapter } from './facebookAdapter';
import { cueAdapter, KICK_REASON } from './platformDesigns';
import { cueWiring } from './cueBridge';
import { notConnected, type ChatAdapter, type ChatPlatform } from './types';
import { chatWordsOf, maskerFor, EMPTY_WORDS } from './blockedWords';
import { comingSoon } from '../../utils/comingSoon';

/**
 * Which chats a session reads, from the destinations of the setup it is live
 * with. Nothing reaches a platform unless STREAM_CHAT_CONNECT is on: with it
 * off (dev, and until the owner turns it on) every platform is "not
 * connected" with the reason, and only the watch page's own chat flows.
 *
 * - YouTube: the workspace's connected YouTube account (Settings > Publishing
 *   accounts), the active broadcast's chat, polling within the quota;
 *   moderation with youtube.force-ssl ('live' or 'moderate').
 * - Twitch: the channel from the setup's brand kit (Social links > Twitch),
 *   else the workspace's connected Twitch account, read anonymously;
 *   moderation through that connected account when it is the channel and has
 *   the 'moderate' scopes. Replies need a chat login Cue does not ask for yet.
 * - Facebook: Page live comments when STREAM_CHAT_FACEBOOK is on too
 *   (facebookAdapter.ts). Kick: not available (platformDesigns.ts).
 */

const OFF = 'Platform chat is not turned on for this server yet.';
const FB_OFF = 'Facebook live comments are not turned on for this server yet (they need Meta App Review).';
const CHAT_DESTS: ChatPlatform[] = ['youtube', 'twitch', 'facebook', 'kick'];

export interface LiveSetup { platforms: ChatPlatform[]; workspaceId: string; ownerId: string; brandId: string }

/** The setup a session is live with: its chat platforms and the workspace whose accounts read them. */
export async function liveSetup(sessionId: string): Promise<LiveSetup | null> {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return null;
  const s = await Session.findById(sessionId).select('live.setupId').lean<{ live?: { setupId?: mongoose.Types.ObjectId } }>();
  const setupId = s?.live?.setupId;
  if (!setupId) return null;
  const setup = await Setup.findById(setupId).select('userId workspaceId brandId destinations.platform').lean<{ userId: mongoose.Types.ObjectId; workspaceId?: mongoose.Types.ObjectId; brandId?: mongoose.Types.ObjectId; destinations?: Array<{ platform: string }> }>();
  if (!setup) return null;
  const platforms = [...new Set((setup.destinations ?? []).map((d) => d.platform))].filter((p): p is ChatPlatform => (CHAT_DESTS as string[]).includes(p));
  const workspaceId = setup.workspaceId ? String(setup.workspaceId) : String((await personalWorkspace(String(setup.userId)))._id);
  return { platforms, workspaceId, ownerId: String(setup.userId), brandId: setup.brandId ? String(setup.brandId) : '' };
}

type Holder = Parameters<typeof tokenDepsFor>[0];

async function connectedAccount(workspaceId: string, platform: 'youtube' | 'twitch' | 'facebook') {
  return SocialAccount.findOne({ workspaceId, platform, status: 'connected' }).sort({ connectedAt: -1 }).select('+accessSealed +refreshSealed');
}

/** A token function that refreshes in place (tokens.ts accessToken), so the next call reuses the new token. */
function tokenOf(acc: NonNullable<Awaited<ReturnType<typeof connectedAccount>>>): () => Promise<string> {
  const deps = tokenDepsFor(acc as Holder);
  const holder = { ...acc.toObject(), platform: acc.platform };
  return () => accessToken(holder, deps);
}

async function youtubeAdapter(live: LiveSetup, sessionId: string): Promise<ChatAdapter> {
  const acc = await connectedAccount(live.workspaceId, 'youtube');
  if (!acc) return notConnected('youtube', 'Connect YouTube in Settings > Publishing accounts to read its chat here.');
  const scopes: string[] = Array.isArray(acc.scopes) ? acc.scopes : [];
  const forceSsl = grants('youtube', scopes, 'moderate');
  return new YoutubeChatAdapter({
    http: tokenDepsFor(acc as Holder).http,
    token: tokenOf(acc),
    quota: mongoQuotaStore,
    limit: env.YOUTUBE_DAILY_QUOTA,
    // Two uploads' worth is always kept: chat never costs the owner a publish.
    reserve: 2 * uploadCost(env.YOUTUBE_UPLOAD_UNITS, true),
    canReply: forceSsl,
    canModerate: forceSsl,
    // One reader per broadcast, shared with the YouTube alert source.
    subscribe: subscribeYoutubeChat,
    sessionId,
    accountId: String(acc._id),
  });
}

/** Moderation for a Twitch channel: the connected account must be that channel and hold the 'moderate' scopes. */
function twitchMod(acc: Awaited<ReturnType<typeof connectedAccount>>, channel: string): TwitchModerator {
  if (!acc) return twitchModOff('Moderating Twitch chat needs your Twitch account connected in Settings > Live sources.', false);
  if ((acc.handle ?? '').toLowerCase() !== channel) return twitchModOff(`The connected Twitch account is ${acc.handle || acc.name}, not this channel; only the channel can moderate from Cue.`, false);
  if (!grants('twitch', acc.scopes ?? [], 'moderate')) return twitchModOff('Moderating Twitch chat needs permission from your Twitch account.', true);
  const clientId = socialConfig().twitch.clientId;
  if (!clientId) return twitchModOff(comingSoon('Moderating Twitch chat from Cue'), false);
  return twitchModerator({ http: tokenDepsFor(acc as Holder).http, clientId, broadcasterId: acc.externalId, token: tokenOf(acc) });
}

async function twitchAdapter(live: LiveSetup): Promise<ChatAdapter> {
  const brand = live.brandId ? await Brand.findById(live.brandId).select('handles').lean<{ handles?: Record<string, unknown> }>() : null;
  const acc = await connectedAccount(live.workspaceId, 'twitch');
  const channel = (normalizeHandle('twitch', brand?.handles?.twitch) || normalizeHandle('twitch', acc?.handle)).toLowerCase();
  if (!channel) return notConnected('twitch', 'Add your Twitch channel to the brand kit (Social links), or connect Twitch, to read its chat here.');
  return new TwitchChatAdapter({ channel, mod: twitchMod(acc, channel) });
}

async function facebookAdapter(live: LiveSetup): Promise<ChatAdapter> {
  if (!env.STREAM_CHAT_FACEBOOK) return notConnected('facebook', FB_OFF);
  const acc = await connectedAccount(live.workspaceId, 'facebook');
  if (!acc) return notConnected('facebook', 'Connect your Facebook Page in Settings > Publishing accounts to read its live comments here.');
  return new FacebookChatAdapter({ http: tokenDepsFor(acc as Holder).http, pageId: acc.externalId, token: tokenOf(acc), canComment: grants('facebook', acc.scopes ?? [], 'engage') });
}

const BUILD: Record<Exclude<ChatPlatform, 'cue' | 'kick'>, (live: LiveSetup, sessionId: string) => Promise<ChatAdapter>> = { youtube: youtubeAdapter, twitch: twitchAdapter, facebook: facebookAdapter };

/** One adapter per chat platform the stream goes to, plus the watch page. */
export async function buildAdapters(sessionId: string, connect = env.STREAM_CHAT_CONNECT): Promise<ChatAdapter[]> {
  const wire = await cueWiring(sessionId).catch((error: Error) => { logger.warn('Stream chat: watch page chat not read', { sessionId, error: error.message }); return 'no-watch-page' as const; });
  const out: ChatAdapter[] = [cueAdapter(wire)];
  let live: LiveSetup | null = null;
  try { live = await liveSetup(sessionId); } catch (error) { logger.warn('Stream chat: setup not read', { sessionId, error: (error as Error).message }); }
  if (!live) return out;
  for (const p of live.platforms) {
    if (p === 'kick' || p === 'cue') { out.push(notConnected(p, KICK_REASON)); continue; }
    if (!connect) { out.push(notConnected(p, OFF)); continue; }
    try {
      out.push(await BUILD[p](live, sessionId));
    } catch (error) {
      logger.warn('Stream chat: adapter not built', { sessionId, platform: p, error: (error as Error).message });
      out.push(notConnected(p, 'Could not connect to this chat. Try again in a minute.'));
    }
  }
  return out;
}

/** The blocked-words mask of the workspace a session streams for (the starting list when there is no setup). */
export async function maskerOfSession(sessionId: string): Promise<(text: string) => string> {
  const live = await liveSetup(sessionId).catch(() => null);
  return maskerFor(live ? await chatWordsOf(live.workspaceId) : EMPTY_WORDS);
}
