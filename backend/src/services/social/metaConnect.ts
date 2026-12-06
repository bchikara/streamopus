import type mongoose from 'mongoose';
import { SocialAccount } from '../../models/SocialAccount';
import type { SocialConfig } from './config';
import { exchangeCode } from './oauth';
import { destinationTokens, metaDestinations, type MetaDestination } from './metaOAuth';
import { sealTokens } from './tokens';
import { PLATFORM_NAME, type ConnectPurpose, type Http, type MetaPlatform } from './types';

/**
 * The end of a Meta connect: one Facebook Login can hand over several Pages
 * (or several Instagram accounts linked to them), so every one the person
 * manages is saved as its own connected account. Reconnecting the same Page
 * or Instagram account updates its row.
 */

type Id = mongoose.Types.ObjectId;

/** `purposes`: what the connect asked for ('engage' adds the comment permissions, recorded on each account). */
export interface MetaConnectState { userId: Id; workspaceId: Id; redirectUri: string; purposes?: ConnectPurpose[] }

const NONE: Record<MetaPlatform, string> = {
  facebook: 'No Facebook Page came back. Pick at least one Page when Facebook asks, then connect again.',
  instagram: 'No Instagram professional account came back. Switch the Instagram account to Business or Creator, link it to a Facebook Page, then connect again.',
};

async function saveDestination(st: MetaConnectState, d: MetaDestination, userToken: string, metaUserId: string): Promise<void> {
  const sealed = sealTokens(destinationTokens(d, { token: userToken }, d.platform, Date.now(), st.purposes));
  await SocialAccount.findOneAndUpdate(
    { workspaceId: st.workspaceId, platform: d.platform, externalId: d.externalId },
    {
      $set: {
        userId: st.userId, name: d.name, handle: d.handle, avatarUrl: d.avatarUrl, status: 'connected', connectedAt: new Date(),
        accessSealed: sealed.accessSealed, refreshSealed: sealed.refreshSealed, expiresAt: sealed.expiresAt, scopes: sealed.scopes,
        metaPageId: d.pageId, metaUserId,
      },
      $unset: { lastError: 1, refreshExpiresAt: 1, lostAt: 1, expiryWarnedFor: 1 },
    },
    { upsert: true, setDefaultsOnInsert: true },
  );
}

/** Swaps the code, lists the Pages / Instagram accounts, saves each. `name` says what was connected. */
export async function finishMeta(http: Http, platform: MetaPlatform, code: string, st: MetaConnectState, cfg: SocialConfig): Promise<{ ok: true; name: string } | { ok: false; message: string }> {
  const user = await exchangeCode(http, platform, { creds: cfg[platform], code, redirectUri: st.redirectUri });
  const { metaUserId, list } = await metaDestinations(http, user.accessToken, platform);
  if (!list.length) return { ok: false, message: NONE[platform] };
  for (const d of list) await saveDestination(st, d, user.accessToken, metaUserId);
  return { ok: true, name: list.length === 1 ? list[0].name : `${list.length} ${platform === 'facebook' ? 'Pages' : `${PLATFORM_NAME.instagram} accounts`}` };
}
