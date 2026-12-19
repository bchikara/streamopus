import mongoose from 'mongoose';
import { deletePublisherOfAccount } from '../publisher/privacy';
import { SocialAccount, SocialOAuthState, type ISocialAccount, type ISocialOAuthState } from '../../models/SocialAccount';
import { SocialPost } from '../../models/SocialPost';
import User from '../../models/User';
import { currentWorkspace, loadWorkspace, workspaceRole } from '../workspaceAccess';
import { can, type WorkspaceRole } from '../../utils/workspaceRoles';
import { logger } from '../../utils/logger';
import { seal, open } from '../../utils/secretBox';
import { isSetUp, notSetUpMessage, redirectUri, socialConfig, type SocialConfig } from './config';
import { authUrl, defaultPurpose, exchangeCode, grants, hashToken, makePkce, PURPOSE_SCOPES, randomToken, revokeToken, scopesFor, supports, withImplied } from './oauth';
import { purgeEngageOfAccount } from '../engage/cleanup';
import { deleteAudienceOf } from './audience/audience';
import { linkTwitchAlerts, unlinkAlertsOfAccount } from '../alerts/sources/twitchLink';
import { openToken, sealTokens, type TokenDeps } from './tokens';
import { youtubeChannel } from './youtubeApi';
import { tiktokProfile } from './tiktokApi';
import { finishMeta } from './metaConnect';
import { revokeMeta } from './metaOAuth';
import { linkedinProfile } from './linkedinApi';
import { xProfile } from './xApi';
import { twitchUser } from './twitchApi';
import { isLx, liPostAnalytics, lxMissingScope, usesPkce } from './oauthLx';
import { env } from '../../config/env';
import { markAccountLost } from './accountLoss';
import { fakePlatformHttp } from './stub/fakePlatforms';
import { isConnectPurpose, isMetaPlatform, isPublishPlatform, PLATFORM_NAME, SocialError, type ConnectPurpose, type Http, type PlatformProfile, type SocialPlatform, type TokenSet } from './types';

/**
 * Publishing accounts and Live sources, per workspace: connecting (state + PKCE + a cookie
 * that ties the return to the browser that started it), listing, publishing
 * rights (editors and up in the account's workspace), disconnecting (the
 * person who connected it, or an owner/admin; tokens revoked at the
 * platform), and cleanup when a member leaves or an account is deleted.
 */

type Id = mongoose.Types.ObjectId;
const oid = (v: unknown): Id | null => (typeof v === 'string' && mongoose.Types.ObjectId.isValid(v) ? new mongoose.Types.ObjectId(v) : null);
const STATE_TTL_MS = 10 * 60_000;

/** TEST ONLY (SOCIAL_STUB, never in production): the in-process fake of the six platforms answers instead of the network. */
const fake: Http | null = env.SOCIAL_STUB ? fakePlatformHttp() : null;

export const fetchHttp: Http = (url, init) => (fake ? fake(url, init) : fetch(url, { ...init, signal: init?.signal ?? AbortSignal.timeout(60_000) }));

/** TEST ONLY: the platform's sign-in page is the fake's, which sends the browser straight back to the callback. */
function stubAuthUrl(platform: SocialPlatform, redirect: string, state: string): string {
  const base = redirect.replace(/\/api\/social\/oauth\/.*$/, '');
  return `${base}/api/social/stub/authorize/${platform}?${new URLSearchParams({ state, redirect_uri: redirect }).toString()}`;
}

export class NotSetUpError extends Error {
  constructor(public platform: SocialPlatform, purpose?: ConnectPurpose) { super(notSetUpMessage(platform, purpose)); }
}

export interface AccountView {
  id: string;
  platform: SocialPlatform;
  name: string;
  handle?: string;
  avatarUrl?: string;
  status: 'connected' | 'reconnect';
  lastError?: string;
  connectedBy: string;
  mine: boolean;
  canDisconnect: boolean;
  connectedAt: string;
  /** LinkedIn: Company Pages this account may post as. */
  organizations?: Array<{ urn: string; name: string }>;
  /** X: the account's post length. */
  textLimit?: number;
  /** What the granted scopes allow: publishing videos, going live by signing in. */
  /** What the granted scopes allow: publishing videos, going live by signing in, answering comments (services/engage/). */
  can: { publish: boolean; live: boolean; engage: boolean; analytics: boolean; moderate: boolean };
}

type AccountLean = Pick<ISocialAccount, 'workspaceId' | 'userId' | 'platform' | 'name' | 'handle' | 'avatarUrl' | 'status' | 'lastError' | 'connectedAt' | 'organizations' | 'textLimit' | 'scopes'> & { _id: Id };

export const canDisconnect = (role: WorkspaceRole | null, connectedBy: string, userId: string): boolean => connectedBy === userId || can(role, 'members');

function view(a: AccountLean, userId: string, role: WorkspaceRole | null, names: Map<string, string>): AccountView {
  const by = String(a.userId);
  return {
    id: String(a._id), platform: a.platform, name: a.name, handle: a.handle, avatarUrl: a.avatarUrl, status: a.status, lastError: a.lastError,
    connectedBy: names.get(by) ?? 'A teammate', mine: by === userId, canDisconnect: canDisconnect(role, by, userId), connectedAt: a.connectedAt.toISOString(),
    ...(a.organizations?.length ? { organizations: a.organizations.map((o) => ({ urn: o.urn, name: o.name })) } : {}), ...(a.textLimit ? { textLimit: a.textLimit } : {}),
    can: { publish: grants(a.platform, a.scopes ?? [], 'publish'), live: grants(a.platform, a.scopes ?? [], 'live'), engage: grants(a.platform, a.scopes ?? [], 'engage'), analytics: grants(a.platform, a.scopes ?? [], 'analytics'), moderate: grants(a.platform, a.scopes ?? [], 'moderate') },
  };
}

/** Accounts of the workspace the person is in now. */
export async function listAccounts(userId: string): Promise<{ workspaceId: string; accounts: AccountView[] }> {
  const { ws, role } = await currentWorkspace(userId);
  const rows = await SocialAccount.find({ workspaceId: ws._id }).sort({ platform: 1, connectedAt: 1 }).lean<AccountLean[]>();
  const people = await User.find({ _id: { $in: rows.map((r) => r.userId) } }).select('name').lean<Array<{ _id: Id; name?: string }>>();
  const names = new Map(people.map((p) => [String(p._id), p.name || 'A teammate']));
  return { workspaceId: String(ws._id), accounts: rows.map((r) => view(r, userId, role, names)) };
}

/** The purposes a connect asks for: the ones given that the platform has (answering comments brings publishing), else its default one. */
export function connectPurposes(platform: SocialPlatform, raw: unknown): ConnectPurpose[] {
  const given = (Array.isArray(raw) ? raw : [raw]).filter(isConnectPurpose).filter((p) => supports(platform, p));
  return given.length ? [...new Set(withImplied(given))] : [defaultPurpose(platform)];
}

/**
 * Only Google merges a new consent with the old one (include_granted_scopes).
 * Every other platform hands out a token with only the scopes asked for (and
 * Cue records a Meta account's scopes as asked), so a connect for one purpose
 * also asks again for the purposes this person's account here already has:
 * allowing alerts keeps going live, a plain reconnect keeps results and
 * comments, and the other way round.
 */
async function keepGranted(platform: SocialPlatform, userId: string, wsId: Id, purposes: ConnectPurpose[]): Promise<ConnectPurpose[]> {
  if (platform === 'youtube') return purposes;
  const mine = await SocialAccount.find({ workspaceId: wsId, userId: oid(userId), platform }).select('scopes').lean<Array<{ scopes?: string[] }>>();
  const had = (Object.keys(PURPOSE_SCOPES[platform]) as ConnectPurpose[]).filter((p) => mine.some((a) => grants(platform, a.scopes ?? [], p)));
  return [...new Set([...purposes, ...had])];
}

/** Starts a connect: the platform's sign-in address, and the value for the browser-binding cookie. */
export async function startConnect(userId: string, platform: SocialPlatform, requestBase: string, cfg: SocialConfig = socialConfig(), purposes: ConnectPurpose[] = [defaultPurpose(platform)], back?: 'publish'): Promise<{ url: string; bind: string }> {
  if (!isSetUp(cfg, platform)) throw new NotSetUpError(platform, purposes[0]);
  // LinkedIn results need LinkedIn's approval of the app first; asking for those scopes before would fail the whole sign-in.
  if (platform === 'linkedin' && purposes.includes('analytics') && !liPostAnalytics(cfg.linkedin)) throw new NotSetUpError(platform, 'analytics');
  const { ws, role } = await currentWorkspace(userId);
  if (!can(role, 'edit')) throw new SocialError('fatal', 'Viewers cannot connect accounts. Ask an admin for Editor access.', 403);
  purposes = await keepGranted(platform, userId, ws._id as Id, purposes);
  const state = randomToken();
  const bind = randomToken();
  const pkce = usesPkce(platform) ? makePkce() : null;
  const uri = redirectUri(cfg, platform, requestBase);
  await SocialOAuthState.create({
    stateHash: hashToken(state), bindHash: hashToken(bind), platform, userId: oid(userId), workspaceId: ws._id, purposes,
    verifierSealed: pkce ? seal(pkce.verifier, 'platform-tokens') : undefined, redirectUri: uri, expiresAt: new Date(Date.now() + STATE_TTL_MS), ...(back ? { back } : {}),
  });
  if (fake && isPublishPlatform(platform)) return { url: stubAuthUrl(platform, uri, state), bind };
  return { url: authUrl(platform, { creds: cfg[platform], redirectUri: uri, state, challenge: pkce?.challenge, configId: cfg.metaConfigId || undefined, scopes: scopesFor(platform, purposes) }), bind };
}

export function profileOf(http: Http, platform: SocialPlatform, token: string, cfg: SocialConfig = socialConfig()): Promise<PlatformProfile> {
  if (platform === 'youtube') return youtubeChannel(http, token);
  if (platform === 'twitch') return twitchUser(http, cfg.twitch.clientId, token);
  if (platform === 'linkedin') return linkedinProfile(http, token, { version: cfg.linkedin.apiVersion, orgPosting: cfg.linkedin.orgPosting });
  if (platform === 'x') return xProfile(http, token);
  return tiktokProfile(http, token);
}

/** What to say when the person unticked a permission the connect needs. */
const ALLOW: Record<string, string> = {
  'youtube:publish': 'Allow Cue to upload videos when Google asks, then connect again.',
  'youtube:live': 'Allow Cue to manage your YouTube live streams when Google asks, then connect again.',
  'twitch:live': 'Allow Cue to read your stream key and change your title when Twitch asks, then connect again.',
  'youtube:engage': 'Allow Cue to see, edit and delete your YouTube comments when Google asks, then connect again.',
  'youtube:analytics': 'Allow Cue to view YouTube Analytics reports when Google asks, then connect again.',
  'linkedin:analytics': 'Allow Cue to read your post analytics when LinkedIn asks, then connect again.',
  'x:analytics': 'Allow Cue to read your posts when X asks, then connect again.',
  'twitch:alerts': 'Allow Cue to read your followers, subscriptions and Bits when Twitch asks, then connect again.',
  'youtube:moderate': 'Allow Cue to manage your YouTube live chat when Google asks, then connect again.',
  'twitch:moderate': 'Allow Cue to delete chat messages and ban or time out viewers when Twitch asks, then connect again.',
};

function missingGrant(platform: SocialPlatform, purposes: ConnectPurpose[], scopes: string[]): string | null {
  if (platform === 'tiktok') return null;
  const lacking = purposes.find((p) => !grants(platform, scopes, p));
  return lacking ? ALLOW[`${platform}:${lacking}`] ?? 'Allow every permission Cue asks for, then connect again.' : null;
}

export interface CallbackQuery { code?: string; state?: string; error?: string }
/** `purposes` and `userId` on success, so the caller can send the person back to where they started (alerts) and wake what uses it. */
/** Why a connect did not finish, from a fixed set: the Publish return carries only this code, never free text (security review 2026-12-06). */
export type ConnectFailure = 'denied' | 'expired' | 'browser' | 'permission' | 'failed';
export type CallbackResult = { ok: true; name: string; purposes?: ConnectPurpose[]; userId?: string; workspaceId?: string; back?: 'publish' } | { ok: false; message: string; back?: 'publish'; code?: ConnectFailure };

async function saveAccount(st: { userId: Id; workspaceId: Id; platform: SocialPlatform }, tokens: TokenSet, profile: PlatformProfile): Promise<void> {
  const sealed = sealTokens(tokens);
  const keepRefresh = sealed.refreshSealed ? {} : { refreshSealed: undefined };
  await SocialAccount.findOneAndUpdate(
    { workspaceId: st.workspaceId, platform: st.platform, externalId: profile.externalId },
    {
      $set: {
        userId: st.userId, name: profile.name, handle: profile.handle, avatarUrl: profile.avatarUrl, status: 'connected', connectedAt: new Date(),
        ...(profile.organizations ? { organizations: profile.organizations } : {}), ...(profile.textLimit ? { textLimit: profile.textLimit } : {}),
        accessSealed: sealed.accessSealed, expiresAt: sealed.expiresAt, refreshExpiresAt: sealed.refreshExpiresAt, scopes: sealed.scopes,
        ...(sealed.refreshSealed ? { refreshSealed: sealed.refreshSealed } : keepRefresh),
      },
      $unset: { lastError: 1, lostAt: 1, expiryWarnedFor: 1 },
    },
    { upsert: true, setDefaultsOnInsert: true },
  );
}

/** The platform sent the person back: check state and the browser, swap the code for tokens, save the account. */
export async function finishConnect(platform: SocialPlatform, q: CallbackQuery, bindCookie: string | undefined, http: Http = fetchHttp, cfg: SocialConfig = socialConfig()): Promise<CallbackResult> {
  const name = PLATFORM_NAME[platform];
  if (!q.state) return { ok: false, message: `${name} did not send Cue back the right way. Try connecting again.` };
  const st = await SocialOAuthState.findOneAndDelete({ stateHash: hashToken(q.state), platform });
  if (!st || st.expiresAt.getTime() < Date.now()) return { ok: false, code: 'expired', message: 'That connect link ran out. Try connecting again.' };
  if (!bindCookie || hashToken(bindCookie) !== st.bindHash) return { ok: false, code: 'browser', message: 'Finish connecting in the same browser you started in.' };
  const back = st.back === 'publish' ? { back: 'publish' as const } : {};
  if (q.error) return { ok: false, ...back, code: q.error === 'access_denied' ? 'denied' : 'failed', message: q.error === 'access_denied' ? `${name} was not connected: access was not allowed.` : `${name} was not connected. Try again.` };
  if (!q.code) return { ok: false, ...back, code: 'failed', message: `${name} did not send a sign-in code. Try connecting again.` };
  const r = await completeConnect(platform, st, q.code, http, cfg);
  return r.ok ? { ...r, ...back, workspaceId: String(st.workspaceId) } : { ...r, ...back };
}

type OAuthStateRow = Pick<ISocialOAuthState, 'userId' | 'workspaceId' | 'redirectUri' | 'purposes' | 'verifierSealed'>;

async function completeConnect(platform: SocialPlatform, st: OAuthStateRow, code: string, http: Http, cfg: SocialConfig): Promise<CallbackResult> {
  const name = PLATFORM_NAME[platform];
  try {
    if (isMetaPlatform(platform)) return await finishMeta(http, platform, code, { userId: st.userId, workspaceId: st.workspaceId, redirectUri: st.redirectUri, purposes: connectPurposes(platform, st.purposes) }, cfg);
    const purposes = connectPurposes(platform, st.purposes);
    const tokens = await exchangeCode(http, platform, { creds: cfg[platform], code, redirectUri: st.redirectUri, verifier: st.verifierSealed ? open(st.verifierSealed, 'platform-tokens') : undefined, scopes: scopesFor(platform, purposes) });
    const lxMissing = isLx(platform) ? lxMissingScope(platform, tokens.scopes) : null;
    if (lxMissing) return { ok: false, code: 'permission', message: lxMissing };
    const missing = missingGrant(platform, purposes, tokens.scopes);
    if (missing) return { ok: false, code: 'permission', message: missing };
    const profile = await profileOf(http, platform, tokens.accessToken, cfg);
    await saveAccount({ userId: st.userId, workspaceId: st.workspaceId, platform }, tokens, profile);
    if (platform === 'twitch' && purposes.includes('alerts')) {
      const acc = await SocialAccount.findOne({ workspaceId: st.workspaceId, platform, externalId: profile.externalId }).select('_id externalId name scopes').lean<{ _id: Id; externalId: string; name: string; scopes: string[] }>();
      if (acc) await linkTwitchAlerts(st.userId, acc);
    }
    return { ok: true, name: profile.name, purposes, userId: String(st.userId) };
  } catch (error) {
    logger.warn('Social connect failed', { platform, error: (error as Error).message });
    return { ok: false, message: error instanceof SocialError ? error.message : `${name} was not connected. Try again.` };
  }
}

type SealedAccount = ISocialAccount & { _id: Id };
const withSecrets = (filter: Record<string, unknown>) => SocialAccount.findOne(filter).select('+accessSealed +refreshSealed');

/** An account the person may publish with (editor or up in its workspace), tokens included; null when not. */
export async function accountForPublish(userId: string, accountId: unknown): Promise<SealedAccount | null> {
  const id = typeof accountId === 'string' ? oid(accountId) : null;
  if (!id) return null;
  const acc = await withSecrets({ _id: id });
  if (!acc) return null;
  const ws = await loadWorkspace(acc.workspaceId);
  return ws && can(await workspaceRole(ws, userId), 'edit') ? (acc as SealedAccount) : null;
}

/** A stored account with its tokens, for the publish queue (rights were checked when the post was made). */
export async function accountById(accountId: unknown): Promise<SealedAccount | null> {
  return (await withSecrets({ _id: accountId })) as SealedAccount | null;
}

/** Token handling bound to one stored account. */
export function tokenDepsFor(acc: SealedAccount, http: Http = fetchHttp, cfg: SocialConfig = socialConfig()): TokenDeps {
  return {
    http, cfg,
    save: async (t) => { await SocialAccount.updateOne({ _id: acc._id }, { $set: { ...t, status: 'connected' }, $unset: { lastError: 1 } }); },
    // Once per loss: the account's people get an inbox line and an email (accountLoss.ts).
    lost: async (message) => { await markAccountLost(acc._id, message); },
  };
}

/**
 * Meta's revoke drops the grant for every Page and Instagram account that
 * person connected through the same login, so it is sent only when this is
 * the last of their Meta accounts still connected anywhere in Cue.
 */
async function revokeMetaIfLast(acc: SealedAccount, http: Http, cfg: SocialConfig): Promise<void> {
  if (!acc.metaUserId || !isSetUp(cfg, acc.platform)) return;
  const others = await SocialAccount.countDocuments({ metaUserId: acc.metaUserId, _id: { $ne: acc._id } });
  if (others > 0) return;
  if (!(await revokeMeta(http, cfg[acc.platform], acc.metaUserId))) logger.warn('Meta did not confirm the revoke', { platform: acc.platform, accountId: String(acc._id) });
}

/** Revokes at the platform (refresh token first: Google drops the whole grant with it) and deletes the row. */
async function revokeAndRemove(acc: SealedAccount, http: Http, cfg: SocialConfig): Promise<void> {
  const token = acc.refreshSealed ?? acc.accessSealed;
  if (isMetaPlatform(acc.platform)) await revokeMetaIfLast(acc, http, cfg);
  else if (token && isSetUp(cfg, acc.platform)) {
    let plain = '';
    try { plain = openToken(token); } catch { plain = ''; }
    if (plain && !(await revokeToken(http, acc.platform, cfg[acc.platform], plain))) logger.warn('Platform did not confirm the revoke', { platform: acc.platform, accountId: String(acc._id) });
  }
  await SocialAccount.deleteOne({ _id: acc._id });
  // Commenters' data pulled for the Engager goes with the account (services/engage/cleanup.ts).
  await purgeEngageOfAccount(acc._id);
  // Its audience details go with it (services/social/audience/audience.ts).
  await deleteAudienceOf({ accountId: acc._id });
  await unlinkAlertsOfAccount(acc._id);
  await deletePublisherOfAccount(acc._id);
  await SocialPost.updateMany({ accountId: acc._id, status: { $in: ['scheduled', 'waiting'] } }, { $set: { status: 'cancelled', error: 'The account was disconnected.', purgeAt: new Date(Date.now() + 400 * 86_400_000) }, $unset: { hold: 1, failure: 1, nextTryAt: 1 } });
}

export async function disconnectAccount(userId: string, accountId: string, http: Http = fetchHttp): Promise<boolean> {
  const id = oid(accountId);
  const acc = id ? await withSecrets({ _id: id }) : null;
  if (!acc) return false;
  const ws = await loadWorkspace(acc.workspaceId);
  const role = ws ? await workspaceRole(ws, userId) : null;
  if (!role) return false;
  if (!canDisconnect(role, String(acc.userId), userId)) throw new SocialError('fatal', 'Only the person who connected it, or an owner or admin, can disconnect it.', 403);
  await revokeAndRemove(acc as SealedAccount, http, socialConfig());
  return true;
}

/** Account deletion: every account this person connected, in every workspace, is revoked and removed. */
export async function revokeAllOf(userId: string, http: Http = fetchHttp): Promise<number> {
  const uid = oid(userId);
  if (!uid) return 0;
  const rows = await SocialAccount.find({ userId: uid }).select('+accessSealed +refreshSealed');
  for (const acc of rows) await revokeAndRemove(acc as SealedAccount, http, socialConfig()).catch((e: Error) => logger.warn('Revoke on account deletion failed', { error: e.message }));
  return rows.length;
}

/** A member left or was removed: their own channels stop being the team's. */
export async function disconnectMemberAccounts(workspaceId: unknown, userId: string, http: Http = fetchHttp): Promise<void> {
  const uid = oid(userId);
  const wid = typeof workspaceId === 'string' ? oid(workspaceId) : workspaceId instanceof mongoose.Types.ObjectId ? workspaceId : null;
  if (!uid || !wid) return;
  const rows = await SocialAccount.find({ userId: uid, workspaceId: wid }).select('+accessSealed +refreshSealed');
  for (const acc of rows) await revokeAndRemove(acc as SealedAccount, http, socialConfig()).catch((e: Error) => logger.warn('Revoke on leaving failed', { error: e.message }));
}
