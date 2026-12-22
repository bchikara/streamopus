import path from 'path';
import { WITH_TRASHED } from '../models/trash';
import { SsoIdentity } from '../models/Sso';
import { ScimUser } from '../models/Scim';
import { ShowBookends } from '../models/ShowBookends';
import { unlink } from 'fs/promises';
import mongoose from 'mongoose';
import Meeting from '../models/Meeting';
import MeetingAsk from '../models/MeetingAsk';
import MeetingMemory from '../models/MeetingMemory';
import User from '../models/User';
import Session from '../models/Session';
import { SessionSeries } from '../models/SessionSeries';
import Setup from '../models/Setup';
import Brand from '../models/Brand';
import Template from '../models/Template';
import { EditTemplate } from '../models/EditTemplate';
import CaptionStyle from '../models/CaptionStyle';
import { ClipPreset } from '../models/ClipPreset';
import Background from '../models/Background';
import ChatMessage from '../models/ChatMessage';
import { StreamChatMessage } from '../models/StreamChatMessage';
import Participant from '../models/Participant';
import UserSessionScript from '../models/UserSessionScript';
import { Clip } from '../models/Clip';
import { LookFile } from '../models/LookFile';
import { MultipartUpload } from '../models/MultipartUpload';
import { Edit, Project } from '../models/Project';
import { purgeExports } from './export/exportStore';
import { deleteVersions } from './editVersions';
import { deleteSoundFiles } from './soundLibrary';
import { deleteObject, r2MultipartService } from './r2Service';
import { deleteProjectWithContents } from './recordingPurge';
import { releaseWorkspaces } from './workspaceCleanup';
import { forgetVoicesOf } from './voiceClone/voices';
import { deleteUserPodcasts } from './podcast/podcastStore';
import { logger } from '../utils/logger';
import { MediaFolder } from '../models/MediaFolder';
import { ownAvatarKey } from '../controllers/avatarController';
import Marker from '../models/Marker';
import { LiveTranscriptLine } from '../models/LiveTranscriptLine';
import { AlertLog } from '../models/AlertLog';
import { ChapterSet } from '../models/Chapter';
import { deleteNotifications } from './notifications';
import { MetadataDraft } from '../models/MetadataDraft';
import { EditAssistRun } from '../models/EditAssistRun';
import { AgentConfirmation } from '../models/AgentConfirmation';
import { AgentRun } from '../models/AgentRun';
import { RepurposeDraft } from '../models/RepurposeDraft';
import { LlmUsage } from '../models/LlmUsage';
import { LifecycleSend } from '../models/LifecycleSend';
import { UserPrefs } from '../models/UserPrefs';
import { StreamRun, Usage } from '../models/Usage';
import { ViewerStats } from '../models/ViewerStats';
import { BillingEvent } from '../models/BillingEvent';
import PayoutAccount from '../models/PayoutAccount';
import { LiveBroadcast } from '../models/LiveBroadcast';
import { ScheduledStream } from '../models/ScheduledStream';
import { DripCampaign } from '../models/DripCampaign';
import { cancelForDeletion } from './billing/billingAccount';
import { forgetConsentsOf } from './recordingConsent';
import { forgetReviewOf } from './review/reviewCleanup';
import { Asset, AssetFolder } from '../models/Asset';
import { forgetActivityOf } from './activity';
import { purgeSessionData } from './sessionPurge';
import { purgeQuoteCards } from './quoteCardPurge';
import { deleteWebinarsOf } from './webinarService';
import { DocVersion } from '../models/DocVersion';
import { deleteNotesOfUser, slideSrcsIn } from './slideNotes';
import { SupportThread } from '../models/SupportThread';
import RefreshToken from '../models/RefreshToken';
import { SignInEvent, TrustedDevice, TwoFactor, TwoStepChallenge } from '../models/TwoFactor';
import { UrlImport } from '../models/UrlImport';
import { PhoneUpload } from '../models/PhoneUpload';
import { PhoneCamera } from '../models/PhoneCamera';
import { revokeAllOf } from './social/accounts';
import { revokeAllConnectionsOf } from './connectors/connections';
import { revokeAllCrmOf } from './crm/connections';
import { AgentAction, AgentActionLog } from '../models/AgentAction';
import { forgetEngagerOf } from './engage/cleanup';
import { removeAllSourcesOf } from './alerts/sources/connections';
import { deletePostsOf } from './social/posts';
import { deleteSchedulesOf } from './social/postingSchedule';
import { forgetPublisherOf } from './publisher/privacy';
import { deleteProviderAvatarsOf, forgetAvatarsOf } from './aiAvatar/cleanup';
import { forgetDeveloperOf } from './developer/privacy';
import { forgetGrowthOf } from './growth/privacy';
import { deleteExportsOf } from './contentExport/store';
import { purgePackages } from './lms/store';
import { forgetMoneyOf } from './money/privacy';
import { forgetBookingsOf } from './guestBooking/privacy';
import { dropGuestsOf } from './access/guests';
import { dropRequestsOf } from './access/requests';

/**
 * Deleting an account removes everything the person made, not just their
 * user record (which is all the old endpoint did, leaving recordings, files,
 * sessions and stream keys behind with no owner): every show with its
 * recordings and stored files, sessions they host with everything in them
 * (services/sessionPurge.ts), setups (stream keys included), brands,
 * templates, uploaded images and backgrounds, clips, quote cards, slide
 * notes, support chats, sign-ins and unfinished uploads. Everything in the
 * Trash goes too, at once, not after 30 days: the purges below find trashed
 * takes, edits and episodes like any other (GDPR erasure). Sessions hosted by
 * someone else keep the recordings made there; only this person's own rows go.
 */

export interface DeletionResult { shows: number; sessions: number; files: number; failedFiles: number }

type Id = mongoose.Types.ObjectId;

/** Uploaded setup and brand images are referenced inside scene data as uploads/setup-assets/<file>. */
function assetKeys(docs: unknown[]): string[] {
  const keys = new Set<string>();
  const re = /(?:uploads\/setup-assets\/|\/api\/setups\/assets\/)([A-Za-z0-9._-]+)/g;
  for (const d of docs) for (const m of JSON.stringify(d).matchAll(re)) keys.add(`uploads/setup-assets/${m[1]}`);
  return [...keys];
}

async function removeFiles(keys: string[]): Promise<number> {
  let failed = 0;
  for (const key of keys) if (!(await deleteObject(key))) failed++;
  return failed;
}

interface OwnFiles { count: number; failed: number; slideSrcs: string[] }

/** Stored files the account made outside its shows: scene and brand uploads, library files, the photo, clips, unfinished uploads, backgrounds. */
async function removeOwnFiles(uid: Id, picture?: string): Promise<OwnFiles> {
  const [setups, brands, templates, library] = await Promise.all([
    Setup.find({ userId: uid }).lean(), Brand.find({ userId: uid }).lean(), Template.find({ userId: uid }).lean(),
    Asset.find({ userId: uid }).select('src copies').lean(),
  ]);
  // The asset library holds files nothing refers to any more too (uploaded straight into it).
  const assets = assetKeys([...setups, ...brands, ...templates, ...library]);
  const slideSrcs = slideSrcsIn([...setups, ...templates, ...library]);
  const photo = ownAvatarKey(picture);
  if (photo) assets.push(photo);

  const clips = await Clip.find({ userId: uid }).select('s3Key').lean<{ s3Key?: string }[]>();
  const uploads = await MultipartUpload.find({ userId: uid }).select('key uploadId status').lean<{ key: string; uploadId: string; status: string }[]>();
  for (const u of uploads.filter((x) => x.status !== 'completed')) {
    await r2MultipartService.abortUpload(u.uploadId).catch((e: Error) => logger.warn('Abort of unfinished upload failed', { error: e.message }));
  }
  const ours = (k?: string) => (k && k.startsWith('uploads/') ? [k] : []);
  const failed = await removeFiles([...assets, ...clips.flatMap((c) => ours(c.s3Key)), ...uploads.flatMap((u) => ours(u.key))]);

  const backgrounds = await Background.find({ userId: uid }).select('url').lean<{ url: string }[]>();
  for (const b of backgrounds) {
    if (!b.url.startsWith('/uploads/backgrounds/')) continue;
    await unlink(path.join(process.cwd(), b.url.replace(/^\//, ''))).catch(() => undefined);
  }
  return { count: assets.length + clips.length + uploads.length, failed, slideSrcs };
}

/**
 * What the person said in other hosts' live transcripts (services/liveTranscript/): their lines, and the
 * highlights made of them (a highlight's label is the line's words).
 */
export async function deleteSpokenLines(userId: string): Promise<void> {
  const spoken = await LiveTranscriptLine.find({ speakerId: userId }).select('sessionId lineId').lean<Array<{ sessionId: Id; lineId: string }>>();
  if (spoken.length) await Marker.deleteMany({ $or: spoken.map((l) => ({ sessionId: l.sessionId, lineId: l.lineId })) });
  await LiveTranscriptLine.deleteMany({ speakerId: userId });
}

/** Rows the account owns (by maker), and the sessions it hosts with everything in them. */
async function deleteOwnRows(uid: Id, sessionIds: Id[], slideSrcs: string[]): Promise<void> {
  const mine = { userId: uid };
  const userId = String(uid);
  await purgeSessionData(sessionIds);
  await Promise.all([
    // Rows they made in other people's sessions.
    ChatMessage.deleteMany(mine), StreamChatMessage.deleteMany(mine), Participant.deleteMany(mine), UserSessionScript.deleteMany(mine), Marker.deleteMany(mine), LiveTranscriptLine.deleteMany(mine), deleteSpokenLines(userId), AlertLog.deleteMany(mine),
    Session.deleteMany(mine), SessionSeries.deleteMany(mine), Meeting.deleteMany(mine), MeetingAsk.deleteMany(mine), MeetingMemory.deleteMany(mine), deleteWebinarsOf(mine),
    // The meeting agent: actions they approved and their audit log (connections are revoked before this).
    AgentAction.deleteMany(mine), AgentActionLog.deleteMany(mine),
    // Meetings others shared with them by link: their access goes.
    Meeting.updateMany({ sharedWith: String(uid) }, { $pull: { sharedWith: String(uid) } }),
    // Their "remember this meeting" choices on others' meetings.
    Meeting.updateMany({ $or: [{ memoryOn: String(uid) }, { memoryOff: String(uid) }] }, { $pull: { memoryOn: String(uid), memoryOff: String(uid) } }),
    // Due-date reminders other hosts set for them: no reminder goes to a deleted account.
    Meeting.updateMany({ 'reminders.ownerUserId': String(uid) }, { $pull: { reminders: { ownerUserId: String(uid) } } }),
    Setup.deleteMany(mine), Brand.deleteMany(mine), Template.deleteMany(mine), EditTemplate.deleteMany(mine), DocVersion.deleteMany({ authorId: uid }),
    CaptionStyle.deleteMany(mine), ClipPreset.deleteMany(mine), Background.deleteMany(mine), Clip.deleteMany(mine),
    ChapterSet.deleteMany(mine), MetadataDraft.deleteMany(mine), RepurposeDraft.deleteMany(mine), Edit.deleteMany(mine), MediaFolder.deleteMany(mine),
    Asset.deleteMany(mine), AssetFolder.deleteMany(mine), ShowBookends.deleteMany(mine), deleteVersions(mine), deleteSoundFiles(uid),
    LookFile.deleteMany(mine), MultipartUpload.deleteMany(mine), deleteNotifications(uid), LlmUsage.deleteMany(mine), EditAssistRun.deleteMany(mine), AgentConfirmation.deleteMany(mine), AgentRun.deleteMany(mine), LifecycleSend.deleteMany(mine), UserPrefs.deleteMany(mine),
    Usage.deleteMany(mine), StreamRun.deleteMany(mine), ViewerStats.deleteMany(mine), BillingEvent.deleteMany(mine), PayoutAccount.deleteMany(mine), deletePostsOf(uid), SupportThread.deleteMany(mine), RefreshToken.deleteMany(mine), TwoFactor.deleteMany(mine), TrustedDevice.deleteMany(mine), TwoStepChallenge.deleteMany(mine), SignInEvent.deleteMany(mine),
    UrlImport.deleteMany(mine), PhoneUpload.deleteMany(mine), PhoneCamera.deleteMany(mine), LiveBroadcast.deleteMany(mine), ScheduledStream.deleteMany(mine), DripCampaign.deleteMany(mine), deleteNotesOfUser(uid, slideSrcs),
    // Consent records: theirs as host go; ones they gave in others' sessions stay for that host, anonymised.
    forgetConsentsOf(uid),
    // Review comments and links: on their work they go; written on others' work they stay as "Former member".
    forgetReviewOf(uid),
    // Shows shared with them as a guest, and their access requests.
    dropGuestsOf({ userId: uid }),
    dropRequestsOf({ userId: uid }),
    // Activity lines they wrote stay with their teams as "Deleted account".
    forgetActivityOf(uid),
    // Single sign-on identities linked to the account.
    SsoIdentity.deleteMany({ userId: uid }),
    ScimUser.deleteMany({ userId: uid }),
    deletePostsOf(uid),
    deleteSchedulesOf(uid),
    forgetPublisherOf(uid),
    // AI avatar rows, unfinished renders and voice audio (the models at the provider went first).
    forgetAvatarsOf(userId),
    // Voice clones they made and the consent recordings kept with them.
    forgetVoicesOf(uid),
    // API keys and webhook endpoints they made (they acted for them), with the delivery logs.
    forgetDeveloperOf(uid),
    // Referral code, referrals either way, badge choice and embeds.
    forgetGrowthOf(uid),
    // Guest booking pages, releases, guests' bookings, signed releases and headshots.
    forgetBookingsOf(uid),
  ]);
}

export async function deleteAccountWithContents(userId: string): Promise<DeletionResult | null> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return null;
  const user = await User.findById(userId);
  if (!user) return null;
  const uid = new mongoose.Types.ObjectId(userId);

  // A live subscription is cancelled first: if Stripe refuses, this throws and nothing is deleted.
  await cancelForDeletion(userId, user.billing);
  // Their members' subscriptions end at Stripe next (a refusal stops the deletion), so no fan is charged for a creator who left.
  await forgetMoneyOf(userId);
  // AI avatars: the face and voice models at the provider go next; a refusal there stops the deletion too.
  await deleteProviderAvatarsOf(userId);
  // Engager: logs of the channels they connected and their name on replies they approved (before the accounts go).
  await forgetEngagerOf(userId);
  // Connected YouTube, TikTok, Instagram, Facebook, LinkedIn, X and Twitch accounts: access revoked at the platform first, then removed (and their posts).
  await revokeAllOf(userId).catch((e: Error) => logger.warn('Revoking connected accounts failed', { error: e.message }));
  await revokeAllConnectionsOf(userId).catch((e: Error) => logger.warn('Revoking connected tools failed', { error: e.message }));
  // Webinar CRMs (HubSpot, Salesforce, Mailchimp): revoked at the vendor, then removed; the sync rows go with the registrants.
  await revokeAllCrmOf(userId).catch((e: Error) => logger.warn('Revoking connected CRMs failed', { error: e.message }));
  // Alert sources: Twitch tokens revoked first, then every row (pasted tokens go with them).
  await removeAllSourcesOf(userId).catch((e: Error) => logger.warn('Removing alert sources failed', { error: e.message }));

  // Work made in other people's teams stays with them; teams this account owns pass on.
  await releaseWorkspaces(userId);
  // Shows and sessions in the Trash go too, at once (models/trash.ts WITH_TRASHED).
  const projects = await Project.find({ userId: uid }).setOptions(WITH_TRASHED).select('_id');
  for (const p of projects) await deleteProjectWithContents(String(p._id), userId);
  const sessionIds = (await Session.find({ userId: uid }).setOptions(WITH_TRASHED).select('_id').lean<{ _id: Id }[]>()).map((s) => s._id);

  const own = await removeOwnFiles(uid, user.picture);
  // Exports are removed with their recordings above; this catches any left without one.
  await purgeExports({ userId: uid });
  // Quote cards left on recordings outside their shows (cards on team work passed on above stay with the team).
  const cards = await purgeQuoteCards({ userId: uid });
  // Podcasts: feeds stop answering, stored episode files, covers and download counts go too (episodes in the Trash included).
  await deleteUserPodcasts(uid);
  // "Download all my content" archives: their stored parts and rows, at once.
  await deleteExportsOf(uid);
  // Export for LMS packages they made: zips deleted, streamed links stop (services/lms/).
  await purgePackages({ userId: uid });
  await deleteOwnRows(uid, sessionIds, own.slideSrcs);

  // Their place in other people's sessions (crew lists) goes too.
  await Session.updateMany({ 'crew.userId': uid }, { $pull: { crew: { userId: uid } } });
  await Session.updateMany({ $or: [{ stage: uid }, { stageAsk: uid }] }, { $pull: { stage: uid, stageAsk: uid } });
  await User.deleteOne({ _id: uid });

  const failedFiles = own.failed + cards.failed;
  const files = own.count - own.failed;
  logger.info('Account deleted with its contents', { userId, shows: projects.length, sessions: sessionIds.length, files, failedFiles });
  return { shows: projects.length, sessions: sessionIds.length, files, failedFiles };
}
