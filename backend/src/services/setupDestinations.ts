import mongoose from 'mongoose';
import { PLATFORMS, defaultFormat, type IDestinationLive, type ISetup, type ISetupDestination, type Platform } from '../models/Setup';
import { SocialAccount } from '../models/SocialAccount';
import { seal } from '../utils/secretBox';
import { targetHost } from './liveView';
import { docHome } from '../utils/workspaceRoles';
import { personalWorkspace } from './workspaceAccess';
import { accountForPublish } from './social/accounts';
import { grants } from './social/oauth';
import { isLivePlatform, PLATFORM_NAME, type SocialPlatform } from './social/types';
import { isPresetId, type PresetId } from '../utils/streamPresets';
import { clampDelay } from '../utils/streamDelay';
import { backupModeOf } from '../utils/streamHealth/backup';

/**
 * A setup's destinations: validating what the editor sends and what the
 * list shows. A destination either has a stream URL and key (sealed, only
 * the last four ever shown) or names a connected account to go live with by
 * signing in (YouTube, Twitch), with that platform's go-live settings.
 * That account must belong to the setup's own workspace, and the person
 * saving it must be allowed to use it (security review 2026-11-30).
 */

/** The workspace a setup lives in: its own, or (made before workspaces) its maker's personal one. */
export async function setupWorkspaceId(doc: { userId?: unknown; workspaceId?: unknown }): Promise<string | null> {
  const home = docHome(doc as Parameters<typeof docHome>[0]);
  if (home.kind === 'workspace') return home.id;
  if (home.kind === 'personal') return String((await personalWorkspace(home.ownerId))._id);
  return null;
}

/** Platforms whose ingest address is fixed. The others give one per stream or region, so the user pastes it. */
export const KNOWN_INGEST: Partial<Record<Platform, string>> = {
  youtube: 'rtmp://a.rtmp.youtube.com/live2',
  twitch: 'rtmp://live.twitch.tv/app',
  facebook: 'rtmps://live-api-s.facebook.com:443/rtmp/',
};

export interface DestinationInput {
  id?: string; platform?: string; label?: string; rtmpUrl?: string; streamKey?: string; format?: string; preset?: unknown;
  delaySec?: unknown; backupMode?: unknown;
  accountId?: string | null; live?: { privacy?: unknown; madeForKids?: unknown; categoryId?: unknown; categoryName?: unknown };
}

type Dest = ISetupDestination & { _id: mongoose.Types.ObjectId };
const idOf = (d: ISetupDestination): string => String((d as Dest)._id);
const formatOf = (raw: unknown, platform: Platform): 'landscape' | 'portrait' | 'square' => (raw === 'portrait' || raw === 'landscape' || raw === 'square' ? raw : defaultFormat(platform));

/** The preset and the canvas it implies: Vertical is the 9:16 canvas, Square the 1:1, the 16:9 sizes landscape; Recommended keeps the chosen canvas. */
function presetAndFormat(raw: DestinationInput, platform: Platform): { preset?: PresetId; format: 'landscape' | 'portrait' | 'square' } {
  const preset = isPresetId(raw.preset) && raw.preset !== 'auto' ? raw.preset : undefined;
  if (preset === 'vertical') return { preset, format: 'portrait' };
  if (preset === 'square') return { preset, format: 'square' };
  if (preset) return { preset, format: 'landscape' };
  return { format: formatOf(raw.format, platform) };
}

/** Stream delay and backup server choices (tracker stream-abr-delay-failover); the defaults are not stored. */
function deliveryOf(raw: DestinationInput): { delaySec?: number; backupMode?: 'both' | 'off' } {
  const delaySec = clampDelay(raw.delaySec);
  const mode = backupModeOf(raw.backupMode);
  return { ...(delaySec ? { delaySec } : {}), ...(mode !== 'failover' ? { backupMode: mode } : {}) };
}

function liveSettings(platform: Platform, raw: DestinationInput['live'], prior?: IDestinationLive): IDestinationLive {
  const r = raw ?? {};
  if (platform === 'youtube') {
    const privacy = r.privacy === 'public' || r.privacy === 'unlisted' || r.privacy === 'private' ? r.privacy : 'public';
    return { privacy, madeForKids: r.madeForKids === true, ...(prior?.ytStreamId ? { ytStreamId: prior.ytStreamId } : {}) };
  }
  const categoryId = typeof r.categoryId === 'string' && /^\d{1,20}$/.test(r.categoryId) ? r.categoryId : undefined;
  const categoryName = categoryId && typeof r.categoryName === 'string' ? r.categoryName.trim().slice(0, 140) : undefined;
  return { ...(categoryId ? { categoryId, categoryName } : {}) };
}

/** A signed-in destination: an account the person may use, on the same platform, in the setup's workspace. */
async function signedIn(raw: DestinationInput, platform: Platform, userId: string, home: string | null, prior?: ISetupDestination): Promise<ISetupDestination | string> {
  if (!isLivePlatform(platform)) return `Signing in is not available for ${platform}; paste a stream key.`;
  const acc = await accountForPublish(userId, raw.accountId);
  if (!acc || acc.platform !== platform) return `Pick a connected ${PLATFORM_NAME[platform]} account, or connect one in Settings > Publishing accounts.`;
  if (!home || String(acc.workspaceId) !== home) return `That ${PLATFORM_NAME[platform]} account is connected to another workspace. Connect it in this workspace's Settings > Publishing accounts.`;
  const sameAccount = prior?.accountId && String(prior.accountId) === String(acc._id);
  return {
    platform, label: raw.label?.trim() || undefined, rtmpUrl: '', keyCipher: '', keyLast4: '', accountId: acc._id as mongoose.Types.ObjectId,
    live: liveSettings(platform, raw.live, sameAccount ? prior?.live : undefined), ...presetAndFormat(raw, platform), ...deliveryOf(raw),
  };
}

/**
 * Validate and build destinations; an existing destination keeps its key
 * unless a new one is given. `home` is the setup's workspace id: a
 * signed-in destination's account must be connected there.
 */
export async function buildDestinations(input: unknown, userId: string, home: string | null, existing: ISetupDestination[] = []): Promise<ISetupDestination[] | string> {
  if (!Array.isArray(input)) return 'Add at least one destination.';
  const out: ISetupDestination[] = [];
  for (const raw of input as DestinationInput[]) {
    const platform = raw.platform as Platform;
    if (!PLATFORMS.includes(platform)) return 'Pick a platform for each destination.';
    const prior = raw.id ? existing.find((d) => idOf(d) === raw.id) : undefined;
    if (raw.accountId) {
      const d = await signedIn(raw, platform, userId, home, prior);
      if (typeof d === 'string') return d;
      out.push(d);
      continue;
    }
    const rtmpUrl = (raw.rtmpUrl?.trim() || KNOWN_INGEST[platform] || '');
    if (!/^rtmps?:\/\/\S+$/i.test(rtmpUrl)) return `Paste the stream URL for ${platform} (it starts with rtmp:// or rtmps://).`;
    const key = raw.streamKey?.trim();
    // A destination switched from signing in to a key has no saved key to keep.
    const priorKey = prior && !prior.accountId && prior.keyCipher ? prior : undefined;
    if (!key && !priorKey) return `Add the stream key for ${platform}.`;
    out.push({
      platform, label: raw.label?.trim() || undefined, rtmpUrl,
      keyCipher: key ? seal(key) : priorKey!.keyCipher,
      keyLast4: key ? key.slice(-4) : priorKey!.keyLast4,
      ...presetAndFormat(raw, platform), ...deliveryOf(raw),
    });
  }
  return out;
}

export interface AccountBrief { id: string; platform: SocialPlatform; name: string; status: 'connected' | 'reconnect'; canLive: boolean }

/** The connected accounts named by these setups, by id (one query). */
export async function accountsOf(setups: ISetup[]): Promise<Map<string, AccountBrief>> {
  const ids = setups.flatMap((s) => s.destinations.map((d) => d.accountId).filter((x): x is mongoose.Types.ObjectId => Boolean(x)));
  if (!ids.length) return new Map();
  const rows = await SocialAccount.find({ _id: { $in: ids } }).select('platform name status scopes').lean<Array<{ _id: mongoose.Types.ObjectId; platform: SocialPlatform; name: string; status: 'connected' | 'reconnect'; scopes?: string[] }>>();
  return new Map(rows.map((r) => [String(r._id), { id: String(r._id), platform: r.platform, name: r.name, status: r.status, canLive: grants(r.platform, r.scopes ?? [], 'live') }]));
}

/**
 * How a destination is listed: never a key, only its last four; a
 * signed-in one shows its account (null when it was disconnected). The
 * ingest URL and last four go only to people who may edit the setup (a
 * custom service can carry a secret in its URL); others see the host.
 */
export function destinationView(d: ISetupDestination, accounts: Map<string, AccountBrief>, canEdit = true) {
  const base = { id: idOf(d), platform: d.platform, label: d.label ?? null, format: d.format ?? defaultFormat(d.platform), preset: d.preset ?? 'auto', delaySec: d.delaySec ?? 0, backupMode: d.backupMode ?? 'failover' };
  if (d.accountId) {
    const live = d.live ?? {};
    return {
      ...base, rtmpUrl: '', keyLast4: '', signedIn: true, account: accounts.get(String(d.accountId)) ?? null, accountId: String(d.accountId),
      live: { privacy: live.privacy ?? null, madeForKids: live.madeForKids ?? false, categoryId: live.categoryId ?? null, categoryName: live.categoryName ?? null },
    };
  }
  return { ...base, rtmpUrl: canEdit ? d.rtmpUrl : '', keyLast4: canEdit ? d.keyLast4 : '', host: targetHost(d.rtmpUrl), signedIn: false };
}
