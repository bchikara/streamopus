import mongoose from 'mongoose';
import User from '../models/User';
import Session from '../models/Session';
import Setup from '../models/Setup';
import Brand from '../models/Brand';
import Template from '../models/Template';
import ChatMessage from '../models/ChatMessage';
import { Clip } from '../models/Clip';
import { ChapterSet } from '../models/Chapter';
import { MetadataDraft } from '../models/MetadataDraft';
import { Track } from '../models/Track';
import { Transcript } from '../models/Transcript';
import { Edit, Export, Project, Recording } from '../models/Project';
import { getPresignedDownloadUrl } from './r2Service';
import { EditVersion } from '../models/EditVersion';
import { SoundFile } from '../models/SoundFile';
import { Notification } from '../models/Notification';
import { Comment } from '../models/Comment';
import { ShareLink } from '../models/ShareLink';
import { Approval } from '../models/Approval';
import { activityForExport } from './activity';
import { LlmUsage } from '../models/LlmUsage';
import { consentsForExport } from './recordingConsent';
import Webinar from '../models/Webinar';
import Meeting from '../models/Meeting';
import { SocialAccount } from '../models/SocialAccount';
import { SocialPost } from '../models/SocialPost';
import Registrant from '../models/Registrant';
import Certificate from '../models/Certificate';
import { logger } from '../utils/logger';

/**
 * Everything an account owns, as one JSON file (GDPR access and portability).
 * Files are listed with download links that work for 7 days. Secrets are
 * left out: the password hash, sign-in tokens and stream keys (only their
 * last four characters, as the app shows them).
 */

const LINK_SECONDS = 7 * 24 * 3600;

async function link(key?: string | null): Promise<string | null> {
  if (!key || !key.startsWith('uploads/')) return null;
  try { return await getPresignedDownloadUrl(key, LINK_SECONDS); } catch (e) {
    logger.warn('Export link failed', { key, error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

/** The editor's exports, each finished file with a download link. The saved copy of the edit is left out (the edit itself is listed). */
async function exportedFiles(uid: mongoose.Types.ObjectId, projectIds: unknown[]) {
  const rows = await Export.find({ $or: [{ userId: uid }, { projectId: { $in: projectIds } }] }).select('-doc -claim -jobId -activeKey')
    .lean<Array<Record<string, unknown> & { files?: Array<{ key: string; name: string }> }>>();
  return Promise.all(rows.map(async (r) => ({ ...r, files: await Promise.all((r.files ?? []).map(async (f) => ({ ...f, download: await link(f.key) }))) })));
}

export async function exportAccount(userId: string): Promise<Record<string, unknown> | null> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return null;
  const uid = new mongoose.Types.ObjectId(userId);
  const user = await User.findById(uid).lean();
  if (!user) return null;
  const { password: _p, emailVerificationToken: _e, passwordResetToken: _r, passwordResetExpires: _x, ...profile } = user as unknown as Record<string, unknown>;

  const projects = await Project.find({ userId: uid }).lean();
  const recordings = await Recording.find({ projectId: { $in: projects.map((p) => p._id) } }).lean();
  const tracks = await Track.find({ recordingId: { $in: recordings.map((r) => r._id) } }).lean<Array<Record<string, unknown> & { s3Key?: string }>>();
  const transcripts = await Transcript.find({ _id: { $in: recordings.map((r) => (r as { transcriptId?: unknown }).transcriptId).filter(Boolean) } }).lean();
  const files = await Promise.all(tracks.map(async (t) => ({ ...t, download: await link(t.s3Key) })));

  const sessions = await Session.find({ userId: uid }).lean();
  const setups = (await Setup.find({ userId: uid }).lean()).map((s) => ({
    ...s,
    destinations: (s.destinations ?? []).map(({ keyCipher: _k, ...d }) => d),
  }));
  const clips = await Clip.find({ userId: uid }).lean<Array<Record<string, unknown> & { s3Key?: string }>>();
  const clipFiles = await Promise.all(clips.map(async (c) => ({ ...c, download: await link(c.s3Key) })));

  return {
    exportedAt: new Date().toISOString(),
    note: 'Download links work for 7 days. Stream keys are not included; only their last four characters.',
    profile,
    shows: projects,
    recordings,
    tracks: files,
    transcripts,
    sessions,
    setups,
    brands: await Brand.find({ userId: uid }).lean(),
    templates: await Template.find({ userId: uid }).lean(),
    clips: clipFiles,
    chapters: await ChapterSet.find({ userId: uid }).lean(),
    publishingCopy: await MetadataDraft.find({ userId: uid }).lean(),
    // Connected YouTube/TikTok accounts without their tokens, and the posts made to them.
    connectedAccounts: await SocialAccount.find({ userId: uid }).select('platform name handle scopes status connectedAt workspaceId').lean(),
    socialPosts: await SocialPost.find({ userId: uid }).lean(),
    edits: await Edit.find({ $or: [{ userId: uid }, { projectId: { $in: projects.map((p) => p._id) } }] }).lean(),
    exports: await exportedFiles(uid, projects.map((p) => p._id)),
    editVersions: await EditVersion.find({ userId: uid }).lean(),
    sounds: await Promise.all((await SoundFile.find({ userId: uid }).select('-peaks').lean()).map(async (s) => ({ ...s, download: await link(`uploads/setup-assets/${s.file}`) }))),
    chatMessages: await ChatMessage.find({ userId: uid }).lean(),
    notifications: await Notification.find({ userId: uid }).select('-dedupeKey').sort({ _id: -1 }).lean(),
    // Review comments they wrote anywhere, and their review links (without the token's hash or sealed copy).
    reviewComments: await Comment.find({ $or: [{ 'author.userId': uid }, { ownerId: uid }] }).select('-author.reviewerId').sort({ createdAt: 1 }).lean(),
    reviewLinks: await ShareLink.find({ ownerId: uid }).select('-tokenHash -sealed').lean(),
    // Approvals they asked for or were asked to give (link reviewers' keys left out), and what they did in their workspaces' activity logs (kept 1 year).
    approvals: await Approval.find({ $or: [{ requestedBy: uid }, { 'approvers.userId': uid }] }).select('-links.key').lean(),
    activity: await activityForExport(uid),
    // Agreements to be recorded this person gave, and the log of who agreed in the sessions they host.
    recordingConsents: await consentsForExport(uid),
    // Registration pages for the host's shows and the people who registered (watch-link nonces and hashes left out).
    webinars: await Webinar.find({ userId: uid }).select('-sent').lean(),
    // Meeting transcripts this person hosted (text only; meetings keep no audio).
    meetings: await Meeting.find({ userId: uid }).lean(),
    registrants: await Registrant.find({ userId: uid }).select('-nonce -tokenHash').lean(),
    certificates: await Certificate.find({ userId: uid }).lean(),
    aiWritingUsage: await LlmUsage.find({ userId: uid }).sort({ createdAt: -1 }).lean(),
  };
}
