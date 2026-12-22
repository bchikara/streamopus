import { SocialAccount } from '../models/SocialAccount';
import { WITH_TRASHED } from '../models/trash';
import { Connection } from '../models/Connection';
import { AgentAction, AgentActionLog } from '../models/AgentAction';
import { MeetingPolicyAudit } from '../models/MeetingPolicyAudit';
import { SocialPost } from '../models/SocialPost';
import { LiveBroadcast } from '../models/LiveBroadcast';
import { PostingSchedule } from '../models/PostingSchedule';
import { PublisherDraft } from '../models/PublisherDraft';
import { AiAvatar } from '../models/AiAvatar';
import { AvatarVideo } from '../models/AvatarVideo';
import { AvatarUsage } from '../models/AvatarUsage';
import { PublisherLog } from '../models/PublisherLog';
import { PublisherSettings } from '../models/PublisherSettings';
import { ClipOutcome, PostMetricSnapshot } from '../models/PostMetrics';
import { AudienceSnapshot } from '../models/AudienceSnapshot';
import { Competitor } from '../models/Competitor';
import { AlertSourceConnection } from '../models/AlertSourceConnection';
import { ApiKey } from '../models/ApiKey';
import { WebhookDelivery, WebhookEndpoint } from '../models/Webhook';
import { ContentExport } from '../models/ContentExport';
import { LmsPackage } from '../models/LmsPackage';
import Tip from '../models/Tip';
import MemberTier from '../models/MemberTier';
import Membership from '../models/Membership';
import MemberPayment from '../models/MemberPayment';
import Product from '../models/Product';
import Purchase from '../models/Purchase';
import SponsorDeal from '../models/SponsorDeal';
import { ShowBookends } from '../models/ShowBookends';
import { UserPrefs } from '../models/UserPrefs';
import { SsoIdentity } from '../models/Sso';
import mongoose from 'mongoose';
import { growthExportQueries } from './growth/privacy';
import { bookingExportQueries } from './guestBooking/privacy';
import Session from '../models/Session';
import { SessionSeries } from '../models/SessionSeries';
import Setup from '../models/Setup';
import Brand from '../models/Brand';
import Template from '../models/Template';
import ChatMessage from '../models/ChatMessage';
import { Clip } from '../models/Clip';
import { ChapterSet } from '../models/Chapter';
import { MetadataDraft } from '../models/MetadataDraft';
import { RepurposeDraft } from '../models/RepurposeDraft';
import { Track } from '../models/Track';
import { Transcript } from '../models/Transcript';
import { Edit, Export, Project, Recording } from '../models/Project';
import { EditVersion } from '../models/EditVersion';
import { DocVersion } from '../models/DocVersion';
import { SoundFile } from '../models/SoundFile';
import { Notification } from '../models/Notification';
import { Comment } from '../models/Comment';
import { ShareLink } from '../models/ShareLink';
import { ShareActivity } from '../models/ShareActivity';
import { Approval } from '../models/Approval';
import { LlmUsage } from '../models/LlmUsage';
import Webinar from '../models/Webinar';
import Meeting from '../models/Meeting';
import MeetingAsk from '../models/MeetingAsk';
import MeetingMemory from '../models/MeetingMemory';
import Registrant from '../models/Registrant';
import PayoutAccount from '../models/PayoutAccount';
import Certificate from '../models/Certificate';
import AudienceMessage from '../models/AudienceMessage';
import { StreamChatMessage } from '../models/StreamChatMessage';
import { Podcast, PodcastEpisode } from '../models/Podcast';
import { QuoteCard } from '../models/QuoteCard';
import { Asset, AssetFolder } from '../models/Asset';
import Background from '../models/Background';
import { LookFile } from '../models/LookFile';
import Workspace from '../models/Workspace';
import Interaction from '../models/Interaction';
import Whiteboard from '../models/Whiteboard';
import { SupportThread } from '../models/SupportThread';
import Marker from '../models/Marker';
import { LiveTranscriptLine } from '../models/LiveTranscriptLine';
import { AlertLog } from '../models/AlertLog';
import Participant from '../models/Participant';
import { StreamReport } from '../models/StreamReport';
import { ViewerStats } from '../models/ViewerStats';
import { StreamRun, Usage } from '../models/Usage';
import SlideNote from '../models/SlideNote';
import CaptionStyle from '../models/CaptionStyle';
import { ClipPreset } from '../models/ClipPreset';
import { EditTemplate } from '../models/EditTemplate';
import UserSessionScript from '../models/UserSessionScript';
import { MediaFolder } from '../models/MediaFolder';
import { activityForExport } from './activity';
import { consentsForExport } from './recordingConsent';
import { getPresignedDownloadUrl } from './r2Service';
import { slideSrcsIn } from './slideNotes';
import { logger } from '../utils/logger';

/**
 * The collections in the account export (services/accountExport.ts), in file
 * order. Each answers a database cursor (streamed row by row) or, for small
 * derived lists, a promise. Stored files carry a signed `download` link.
 */

type Id = mongoose.Types.ObjectId;
type Row = Record<string, unknown>;

export interface ExportCtx { uid: Id; projectIds: Id[]; recordingIds: Id[]; transcriptIds: Id[]; sessionIds: Id[] }
export interface ExportSection { name: string; rows: (ctx: ExportCtx) => AsyncIterable<unknown> | Promise<unknown> }

export const LINK_SECONDS = 7 * 24 * 3600;
const BATCH = 200;

/** A signed, time-limited download link for a stored file of ours, or null. */
export async function link(key?: string | null): Promise<string | null> {
  if (!key || !key.startsWith('uploads/')) return null;
  try { return await getPresignedDownloadUrl(key, LINK_SECONDS); } catch (e) {
    logger.warn('Export link failed', { key, error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

/** Library and scene files are stored as /api/setups/assets/<file> addresses. */
export function assetKey(src?: string | null): string | null {
  if (!src) return null;
  const m = /\/api\/setups\/assets\/([A-Za-z0-9._-]+)/.exec(src);
  if (m) return `uploads/setup-assets/${m[1]}`;
  return src.startsWith('uploads/') ? src : null;
}

/** A lean cursor over a query, rows as plain objects; rows in the Trash are the person's data too (models/trash.ts). */
function cursor(q: mongoose.Query<unknown, unknown>): AsyncIterable<Row> {
  return q.setOptions(WITH_TRASHED).lean<Row[]>().cursor({ batchSize: BATCH }) as unknown as AsyncIterable<Row>;
}

async function* mapRows(rows: AsyncIterable<Row>, fn: (r: Row) => Promise<Row> | Row): AsyncIterable<Row> {
  for await (const r of rows) yield await fn(r);
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const at = (r: Row, path: string): unknown => path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Row)[k] : undefined), r);
/** Adds `download` links for the stored files at these paths (`<path>Download`, or `download` for one). */
const withLinks = (paths: string[]) => async (r: Row): Promise<Row> => {
  const links: Row = {};
  for (const p of paths) links[paths.length === 1 ? 'download' : `${p.replace(/\./g, '_')}Download`] = await link(str(at(r, p)));
  return { ...r, ...links };
};

const mineOrIn = (ctx: ExportCtx) => ({ $or: [{ userId: ctx.uid }, { sessionId: { $in: ctx.sessionIds } }] });

async function exportedFiles(ctx: ExportCtx): Promise<AsyncIterable<Row>> {
  const q = Export.find({ $or: [{ userId: ctx.uid }, { projectId: { $in: ctx.projectIds } }] }).select('-doc -claim -jobId -activeKey');
  return mapRows(cursor(q), async (r) => {
    const files = Array.isArray(r.files) ? (r.files as Row[]) : [];
    return { ...r, files: await Promise.all(files.map(async (f) => ({ ...f, download: await link(str(f.key)) }))) };
  });
}

async function workspaceMemberships(ctx: ExportCtx): Promise<Row[]> {
  const rows = await Workspace.find({ 'members.userId': ctx.uid }).select('name ownerId personalOf members createdAt')
    .lean<Array<{ _id: Id; name: string; ownerId: Id; personalOf?: Id; members: Array<{ userId: Id; role: string; joinedAt: Date }>; createdAt?: Date }>>();
  return rows.map((w) => {
    const me = w.members.find((m) => String(m.userId) === String(ctx.uid));
    return { workspaceId: w._id, name: w.name, personal: Boolean(w.personalOf), owner: String(w.ownerId) === String(ctx.uid), role: me?.role, joinedAt: me?.joinedAt, members: w.members.length };
  });
}

async function slideNotes(ctx: ExportCtx): Promise<AsyncIterable<Row>> {
  const [setups, templates, library] = await Promise.all([
    Setup.find({ userId: ctx.uid }).lean(), Template.find({ userId: ctx.uid }).lean(), Asset.find({ userId: ctx.uid }).select('src').lean(),
  ]);
  return cursor(SlideNote.find({ $or: [{ userId: ctx.uid }, { src: { $in: slideSrcsIn([...setups, ...templates, ...library]) } }] }));
}

const stripKeys = (r: Row): Row => ({
  ...r,
  destinations: (Array.isArray(r.destinations) ? (r.destinations as Row[]) : []).map(({ keyCipher: _k, ...d }) => d),
});

const CORE: ExportSection[] = [
  { name: 'shows', rows: (c) => cursor(Project.find({ userId: c.uid })) },
  { name: 'recordings', rows: (c) => cursor(Recording.find({ projectId: { $in: c.projectIds } })) },
  { name: 'tracks', rows: (c) => mapRows(cursor(Track.find({ recordingId: { $in: c.recordingIds } })), withLinks(['s3Key'])) },
  { name: 'transcripts', rows: (c) => cursor(Transcript.find({ _id: { $in: c.transcriptIds } })) },
  { name: 'sessions', rows: (c) => cursor(Session.find({ userId: c.uid })) },
  // Repeating bookings: the rule, the invite list and the series links.
  { name: 'sessionSeries', rows: (c) => cursor(SessionSeries.find({ userId: c.uid })) },
  { name: 'setups', rows: (c) => mapRows(cursor(Setup.find({ userId: c.uid })), stripKeys) },
  { name: 'brands', rows: (c) => cursor(Brand.find({ userId: c.uid })) },
  { name: 'templates', rows: (c) => cursor(Template.find({ userId: c.uid })) },
  { name: 'clips', rows: (c) => mapRows(cursor(Clip.find({ userId: c.uid })), withLinks(['s3Key'])) },
  { name: 'chapters', rows: (c) => cursor(ChapterSet.find({ userId: c.uid })) },
  { name: 'publishingCopy', rows: (c) => cursor(MetadataDraft.find({ userId: c.uid })) },
  { name: 'writtenDrafts', rows: (c) => cursor(RepurposeDraft.find({ userId: c.uid })) },
  { name: 'edits', rows: (c) => cursor(Edit.find({ $or: [{ userId: c.uid }, { projectId: { $in: c.projectIds } }] })) },
  { name: 'exports', rows: exportedFiles },
  { name: 'editVersions', rows: (c) => cursor(EditVersion.find({ userId: c.uid })) },
  { name: 'docVersions', rows: (c) => cursor(DocVersion.find({ authorId: c.uid })) },
  { name: 'sounds', rows: (c) => mapRows(cursor(SoundFile.find({ userId: c.uid }).select('-peaks')), async (r) => ({ ...r, download: await link(`uploads/setup-assets/${str(r.file) ?? ''}`) })) },
  { name: 'chatMessages', rows: (c) => cursor(ChatMessage.find({ userId: c.uid })) },
  { name: 'notifications', rows: (c) => cursor(Notification.find({ userId: c.uid }).select('-dedupeKey').sort({ _id: -1 })) },
  // Review comments they wrote anywhere, and their review links (without the token's hash or sealed copy).
  { name: 'reviewComments', rows: (c) => cursor(Comment.find({ $or: [{ 'author.userId': c.uid }, { ownerId: c.uid }] }).select('-author.reviewerId').sort({ createdAt: 1 })) },
  { name: 'reviewLinks', rows: (c) => cursor(ShareLink.find({ ownerId: c.uid }).select('-tokenHash -sealed -passHash')) },
  // Who opened, played, commented on or downloaded their review links (no visitor hash).
  { name: 'reviewLinkActivity', rows: (c) => cursor(ShareActivity.find({ ownerId: c.uid }).select('-who -slot').sort({ at: 1 })) },
  // Approvals they asked for or were asked to give (link reviewers' keys left out), and their workspace activity (kept 1 year).
  { name: 'approvals', rows: (c) => cursor(Approval.find({ $or: [{ requestedBy: c.uid }, { 'approvers.userId': c.uid }] }).select('-links.key')) },
  { name: 'activity', rows: (c) => activityForExport(c.uid) },
  // Agreements to be recorded this person gave, and the log of who agreed in the sessions they host.
  { name: 'recordingConsents', rows: (c) => consentsForExport(c.uid) },
  { name: 'webinars', rows: (c) => cursor(Webinar.find({ userId: c.uid }).select('-sent -audience.streamKey')) },
  // Meeting transcripts this person hosted (text only; meetings keep no audio).
  { name: 'meetings', rows: (c) => cursor(Meeting.find({ userId: c.uid })) },
  // Questions they asked the live meeting assistant and its answers (kept 90 days).
  { name: 'meetingAssistant', rows: (c) => cursor(MeetingAsk.find({ userId: c.uid }).sort({ createdAt: 1 })) },
  // What Cue remembers for them across meetings (forgotten rows hold no words and are left out).
  { name: 'meetingMemory', rows: (c) => cursor(MeetingMemory.find({ userId: c.uid, forgotten: false }).sort({ meetingAt: 1, createdAt: 1 })) },
  // The meeting agent: connected tools (Linear, Slack, Jira, Asana, Notion, Google Calendar; never their tokens or Slack's webhook address), what ran, and the audit log.
  { name: 'connectedTools', rows: (c) => cursor(Connection.find({ userId: c.uid }).select('tool accountName scopes target autopilot status connectedAt meta.siteUrl meta.targetKind')) },
  { name: 'meetingAgentActions', rows: (c) => cursor(AgentAction.find({ userId: c.uid }).sort({ createdAt: 1 })) },
  { name: 'meetingAgentLog', rows: (c) => cursor(AgentActionLog.find({ userId: c.uid }).sort({ at: 1 })) },
  // Meeting rule changes this person made as an owner or admin (models/MeetingPolicyAudit.ts).
  { name: 'meetingPolicyChanges', rows: (c) => cursor(MeetingPolicyAudit.find({ actorId: c.uid }).sort({ createdAt: 1 })) },
  // Paid registrations carry Stripe ids and amounts only (no card or billing details; the browser key hash is left out).
  { name: 'registrants', rows: (c) => cursor(Registrant.find({ userId: c.uid }).select('-nonce -tokenHash -payment.browserKeyHash -payment.checkoutUrl')) },
  { name: 'payoutAccount', rows: (c) => cursor(PayoutAccount.find({ userId: c.uid })) },
  { name: 'certificates', rows: (c) => cursor(Certificate.find({ userId: c.uid })) },
  // Chat lines from the view-only audience of webinars they host (hidden ones included, marked).
  { name: 'audienceChat', rows: (c) => cursor(AudienceMessage.find({ userId: c.uid }).sort({ createdAt: 1 })) },
  // Viewer chat from YouTube, Twitch, Facebook and the watch page saved with the takes of sessions they host.
  { name: 'streamChat', rows: (c) => cursor(StreamChatMessage.find({ userId: c.uid }).sort({ sessionId: 1, takeId: 1, takeMs: 1 })) },
  { name: 'aiWritingUsage', rows: (c) => cursor(LlmUsage.find({ userId: c.uid }).sort({ createdAt: -1 })) },
];

/** A signed link for a product file (stored under money/products/, outside uploads/), or null. */
async function linkAny(key?: string): Promise<string | null> {
  if (!key || !/^money\/products\/[A-Za-z0-9._/-]+$/.test(key)) return null;
  try { return await getPresignedDownloadUrl(key, LINK_SECONDS); } catch (e) {
    logger.warn('Export link failed', { error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

/** A product's files with a download link each, never the storage key. */
const productFiles = async (r: Row): Promise<Row> => {
  const files = Array.isArray(r.files) ? (r.files as Row[]) : [];
  return { ...r, files: await Promise.all(files.map(async ({ key, ...f }) => ({ ...f, download: await linkAny(str(key)) }))) };
};

/**
 * Money, show intro/outro, preferences and SSO links (security sweep
 * 2026-12-17 follow-up: these were missing). Tips, members, products and
 * purchases are the ones sold BY this account; member and buyer keys (hash
 * and sealed copy) are never included, nor any storage key.
 */
const MONEY_AND_PREFS: ExportSection[] = [
  { name: 'tips', rows: (c) => cursor(Tip.find({ userId: c.uid }).sort({ createdAt: 1 })) },
  { name: 'memberTiers', rows: (c) => cursor(MemberTier.find({ userId: c.uid })) },
  { name: 'members', rows: (c) => cursor(Membership.find({ userId: c.uid }).select('-keyHash -keySealed').sort({ createdAt: 1 })) },
  { name: 'memberPayments', rows: (c) => cursor(MemberPayment.find({ userId: c.uid }).sort({ paidAt: 1 })) },
  { name: 'products', rows: (c) => mapRows(cursor(Product.find({ userId: c.uid })), productFiles) },
  { name: 'purchases', rows: (c) => cursor(Purchase.find({ userId: c.uid }).select('-keyHash -keySealed').sort({ createdAt: 1 })) },
  { name: 'sponsorDeals', rows: (c) => cursor(SponsorDeal.find({ userId: c.uid })) },
  { name: 'showIntroOutro', rows: (c) => cursor(ShowBookends.find({ userId: c.uid })) },
  { name: 'preferences', rows: (c) => cursor(UserPrefs.find({ userId: c.uid })) },
  // Identity provider links (issuer, subject, address): who their organization says they are. No secrets exist on these rows.
  { name: 'ssoIdentities', rows: (c) => cursor(SsoIdentity.find({ userId: c.uid }).select('issuer sub workspaceId email linkedAt lastAt')) },
];

const MORE: ExportSection[] = [
  { name: 'podcasts', rows: (c) => mapRows(cursor(Podcast.find({ userId: c.uid })), withLinks(['coverKey'])) },
  { name: 'podcastEpisodes', rows: (c) => mapRows(cursor(PodcastEpisode.find({ userId: c.uid })), withLinks(['transcript.srtKey', 'transcript.vttKey'])) },
  { name: 'quoteCards', rows: (c) => mapRows(cursor(QuoteCard.find({ userId: c.uid })), withLinks(['png.s3Key', 'video.file.s3Key'])) },
  { name: 'assetLibrary', rows: (c) => mapRows(cursor(Asset.find({ userId: c.uid })), async (r) => ({ ...r, download: await link(assetKey(str(r.src))) })) },
  { name: 'assetFolders', rows: (c) => cursor(AssetFolder.find({ userId: c.uid })) },
  { name: 'backgrounds', rows: (c) => cursor(Background.find({ userId: c.uid })) },
  // Colour looks: the name and shape; the stored cube itself is binary and left out.
  { name: 'looks', rows: (c) => cursor(LookFile.find({ userId: c.uid }).select('-levels')) },
  { name: 'workspaceMemberships', rows: workspaceMemberships },
  // Polls and Q&A, and whiteboards, of the sessions they host.
  { name: 'pollsAndQa', rows: (c) => cursor(Interaction.find({ sessionId: { $in: c.sessionIds } })) },
  { name: 'whiteboards', rows: (c) => cursor(Whiteboard.find({ sessionId: { $in: c.sessionIds } })) },
  { name: 'supportThreads', rows: (c) => cursor(SupportThread.find({ userId: c.uid }).select('-teamNotifiedAt -notes -assigneeId -messages.staffId')) },
  { name: 'markers', rows: (c) => cursor(Marker.find(mineOrIn(c))) },
  { name: 'alertLog', rows: (c) => cursor(AlertLog.find({ userId: c.uid }).sort({ sessionId: 1, at: 1 })) },
  { name: 'liveTranscript', rows: (c) => cursor(LiveTranscriptLine.find({ $or: [{ userId: c.uid }, { speakerId: String(c.uid) }] }).sort({ sessionId: 1, takeId: 1, startMs: 1 })) },
  // Their own seats in any session, and everyone's in the sessions they host.
  { name: 'participants', rows: (c) => cursor(Participant.find(mineOrIn(c))) },
  { name: 'sessionScripts', rows: (c) => cursor(UserSessionScript.find({ userId: c.uid })) },
  { name: 'streamReports', rows: (c) => cursor(StreamReport.find({ sessionId: { $in: c.sessionIds.map(String) } })) },
  // Viewer counts of their streams (numbers only; nothing about any viewer).
  { name: 'viewerStats', rows: (c) => cursor(ViewerStats.find({ $or: [{ userId: c.uid }, { sessionId: { $in: c.sessionIds.map(String) } }] })) },
  { name: 'usage', rows: (c) => cursor(Usage.find({ userId: c.uid })) },
  { name: 'streamRuns', rows: (c) => cursor(StreamRun.find({ userId: c.uid })) },
  { name: 'slideNotes', rows: slideNotes },
  { name: 'captionStyles', rows: (c) => cursor(CaptionStyle.find({ userId: c.uid })) },
  { name: 'clipPresets', rows: (c) => cursor(ClipPreset.find({ userId: c.uid })) },
  { name: 'editTemplates', rows: (c) => cursor(EditTemplate.find({ userId: c.uid })) },
  { name: 'mediaBins', rows: (c) => cursor(MediaFolder.find({ userId: c.uid })) },
  // Connected YouTube/TikTok/Instagram/Facebook/LinkedIn/X/Twitch accounts without their tokens, the posts made to them, and broadcasts made by signing in.
  { name: 'connectedAccounts', rows: (c) => cursor(SocialAccount.find({ userId: c.uid }).select('platform externalId name handle scopes status connectedAt workspaceId metaPageId organizations')) },
  { name: 'socialPosts', rows: (c) => cursor(SocialPost.find({ userId: c.uid })) },
  { name: 'liveBroadcasts', rows: (c) => cursor(LiveBroadcast.find({ userId: c.uid })) },
  // Queue posting times they last set (times and time zone only).
  { name: 'postingSchedules', rows: (c) => cursor(PostingSchedule.find({ userId: c.uid })) },
  // Publisher drafts written for their clips, its decision log about them or by them, and settings they changed or autopilot they turned on.
  { name: 'publisherDrafts', rows: (c) => cursor(PublisherDraft.find({ userId: c.uid })) },
  // AI avatars they made (with the consent they signed; the model itself lives at the provider) and the videos they asked for.
  { name: 'aiAvatars', rows: (c) => cursor(AiAvatar.find({ userId: c.uid })) },
  { name: 'aiAvatarVideos', rows: (c) => cursor(AvatarVideo.find({ userId: c.uid }).select('-audioKey')) },
  { name: 'aiAvatarUsage', rows: (c) => cursor(AvatarUsage.find({ userId: c.uid })) },
  { name: 'publisherLog', rows: (c) => cursor(PublisherLog.find({ userId: c.uid })) },
  { name: 'publisherSettings', rows: (c) => cursor(PublisherSettings.find({ $or: [{ userId: c.uid }, { 'accounts.setBy': c.uid }] })) },
  // Results read from the platforms for those posts: daily readings, and clip score vs results.
  { name: 'postResults', rows: (c) => cursor(PostMetricSnapshot.find({ userId: c.uid }).sort({ postId: 1, day: 1 })) },
  { name: 'clipResults', rows: (c) => cursor(ClipOutcome.find({ userId: c.uid })) },
  // Audience details read for accounts they connected (aggregate shares only), and channels they chose to follow.
  { name: 'audience', rows: (c) => cursor(AudienceSnapshot.find({ userId: c.uid }).sort({ accountId: 1, day: 1 })) },
  { name: 'competitorsAdded', rows: (c) => cursor(Competitor.find({ addedBy: c.uid }).select('workspaceId platform channelId title handle createdAt')) },
  // Stream alert sources without their tokens or webhook id.
  { name: 'alertSources', rows: (c) => cursor(AlertSourceConnection.find({ userId: c.uid }).select('platform name enabled status connectedAt')) },
  // API keys they made (never the key or its hash), webhook endpoints they added (no signing secret) and those endpoints' delivery log.
  { name: 'apiKeys', rows: (c) => cursor(ApiKey.find({ createdBy: c.uid }).select('workspaceId kind name prefix last4 scopes role expiresAt revokedAt lastUsedAt lastUsedCountry createdAt')) },
  { name: 'webhookEndpoints', rows: (c) => cursor(WebhookEndpoint.find({ createdBy: c.uid }).select('workspaceId url description events enabled disabledReason secretLast4 lastDeliveryAt lastStatus createdAt')) },
  { name: 'webhookDeliveries', rows: async (c) => cursor(WebhookDelivery.find({ endpointId: { $in: await WebhookEndpoint.find({ createdBy: c.uid }).distinct('_id') } }).sort({ createdAt: 1 })) },
  // "Download all my content" requests (no storage keys; the archives themselves are downloaded from Settings).
  { name: 'contentExports', rows: (c) => cursor(ContentExport.find({ userId: c.uid }).select('scope workspaceName status totals error readyAt expiresAt createdAt')) },
  // Export for LMS packages they made (no storage key, no link hash).
  { name: 'lmsPackages', rows: (c) => cursor(LmsPackage.find({ userId: c.uid }).select('source exportId sessionId title version mode passPercent quiz status readyAt zipExpiresAt streamUntil revokedAt createdAt')) },
  ...MONEY_AND_PREFS,
  // Referral code, badge choice, referrals made and the one they came through, embeds (no card keys).
  ...(['growthProfile', 'referrals', 'referredBy', 'embeds', 'trialFunnel'] as const).map((name) => ({ name, rows: (c: ExportCtx) => cursor(growthExportQueries(c.uid)[name] as mongoose.Query<unknown, unknown>) })),
  // Guest booking: pages, releases (every version), guests' bookings (no link secret, no storage key) and signed releases.
  ...(['bookingPages', 'guestReleases', 'guestBookings', 'guestReleaseSignatures'] as const).map((name) => ({ name, rows: (c: ExportCtx) => cursor(bookingExportQueries(c.uid)[name] as mongoose.Query<unknown, unknown>) })),
];

export const SECTIONS: readonly ExportSection[] = [...CORE, ...MORE];
