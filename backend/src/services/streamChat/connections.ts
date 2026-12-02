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
import { normalizeHandle } from '../../utils/socialHandles';
import { logger } from '../../utils/logger';
import { YoutubeChatAdapter } from './youtubeAdapter';
import { TwitchChatAdapter } from './twitchAdapter';
import { cueAdapter } from './platformDesigns';
import { notConnected, type ChatAdapter, type ChatPlatform } from './types';

/**
 * Which chats a session reads, from the destinations of the setup it is live
 * with. Nothing reaches a platform unless STREAM_CHAT_CONNECT is on: with it
 * off (dev, and until the owner turns it on) every platform is "not
 * connected" with the reason, and only the watch page's own chat flows.
 *
 * - YouTube: the workspace's connected YouTube account (Settings > Publishing
 *   accounts), the active broadcast's chat, polling within the quota.
 * - Twitch: the channel from the setup's brand kit (Social links > Twitch),
 *   read anonymously; replies need a Twitch login Cue does not have yet.
 * - Facebook, Kick: designed, not built (services/streamChat/platformDesigns.ts).
 */

const OFF = 'Platform chat is not turned on for this server yet.';
const CHAT_DESTS: ChatPlatform[] = ['youtube', 'twitch', 'facebook', 'kick'];

interface LiveSetup { platforms: ChatPlatform[]; workspaceId: string; ownerId: string; brandId: string }

async function liveSetup(sessionId: string): Promise<LiveSetup | null> {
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

async function youtubeAdapter(live: LiveSetup): Promise<ChatAdapter> {
  const acc = await SocialAccount.findOne({ workspaceId: live.workspaceId, platform: 'youtube', status: 'connected' }).select('+accessSealed +refreshSealed');
  if (!acc) return notConnected('youtube', 'Connect YouTube in Settings > Publishing accounts to read its chat here.');
  const deps = tokenDepsFor(acc as Parameters<typeof tokenDepsFor>[0]);
  // One holder for the whole show: a refresh updates it in place (tokens.ts accessToken), so the next poll reuses the new token.
  const holder = { ...acc.toObject(), platform: 'youtube' as const };
  const scopes: string[] = Array.isArray(acc.scopes) ? acc.scopes : [];
  return new YoutubeChatAdapter({
    http: deps.http,
    token: () => accessToken(holder, deps),
    quota: mongoQuotaStore,
    limit: env.YOUTUBE_DAILY_QUOTA,
    // Two uploads' worth is always kept: chat never costs the owner a publish.
    reserve: 2 * uploadCost(env.YOUTUBE_UPLOAD_UNITS, true),
    canReply: scopes.some((s) => s.endsWith('youtube.force-ssl')),
  });
}

async function twitchAdapter(live: LiveSetup): Promise<ChatAdapter> {
  const brand = live.brandId ? await Brand.findById(live.brandId).select('handles').lean<{ handles?: Record<string, unknown> }>() : null;
  const channel = normalizeHandle('twitch', brand?.handles?.twitch).toLowerCase();
  if (!channel) return notConnected('twitch', 'Add your Twitch channel to the brand kit (Social links) to read its chat here.');
  return new TwitchChatAdapter({ channel });
}

const DESIGN_ONLY: Record<'facebook' | 'kick', string> = {
  facebook: 'Facebook live comments are not available yet.',
  kick: 'Kick chat is not available yet.',
};

/** One adapter per chat platform the stream goes to, plus the watch page. */
export async function buildAdapters(sessionId: string, connect = env.STREAM_CHAT_CONNECT): Promise<ChatAdapter[]> {
  const out: ChatAdapter[] = [cueAdapter()];
  let live: LiveSetup | null = null;
  try { live = await liveSetup(sessionId); } catch (error) { logger.warn('Stream chat: setup not read', { sessionId, error: (error as Error).message }); }
  if (!live) return out;
  for (const p of live.platforms) {
    if (p === 'facebook' || p === 'kick') { out.push(notConnected(p, DESIGN_ONLY[p])); continue; }
    if (!connect) { out.push(notConnected(p, OFF)); continue; }
    try {
      out.push(p === 'youtube' ? await youtubeAdapter(live) : await twitchAdapter(live));
    } catch (error) {
      logger.warn('Stream chat: adapter not built', { sessionId, platform: p, error: (error as Error).message });
      out.push(notConnected(p, 'Could not connect to this chat. Try again in a minute.'));
    }
  }
  return out;
}
