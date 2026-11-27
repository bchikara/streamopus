import Meeting from '../models/Meeting';
import path from 'path';
import Webinar from '../models/Webinar';
import Registrant from '../models/Registrant';
import Certificate from '../models/Certificate';
import { unlink } from 'fs/promises';
import mongoose from 'mongoose';
import User from '../models/User';
import Session from '../models/Session';
import Setup from '../models/Setup';
import Brand from '../models/Brand';
import Template from '../models/Template';
import { EditTemplate } from '../models/EditTemplate';
import CaptionStyle from '../models/CaptionStyle';
import { ClipPreset } from '../models/ClipPreset';
import Background from '../models/Background';
import ChatMessage from '../models/ChatMessage';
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
import { deleteUserPodcasts } from './podcast/podcastStore';
import { logger } from '../utils/logger';
import { MediaFolder } from '../models/MediaFolder';
import { ownAvatarKey } from '../controllers/avatarController';
import Marker from '../models/Marker';
import { deleteInteract } from './interactStore';
import { deleteBoards } from './whiteboardStore';
import { ChapterSet } from '../models/Chapter';
import { deleteNotifications } from './notifications';
import { MetadataDraft } from '../models/MetadataDraft';
import { LlmUsage } from '../models/LlmUsage';
import { StreamRun, Usage } from '../models/Usage';
import { forgetConsentsOf } from './recordingConsent';
import { forgetReviewOf } from './review/reviewCleanup';
import { Asset, AssetFolder } from '../models/Asset';
import { forgetActivityOf } from './activity';
import { revokeAllOf } from './social/accounts';
import { deletePostsOf } from './social/posts';

/**
 * Deleting an account removes everything the person made, not just their
 * user record (which is all the old endpoint did, leaving recordings, files,
 * sessions and stream keys behind with no owner): every show with its
 * recordings and stored files, sessions they host and their chat, setups
 * (stream keys included), brands, templates, uploaded images and
 * backgrounds, clips and unfinished uploads. Sessions hosted by someone else
 * keep the recordings made there; only this person's own rows go.
 */

export interface DeletionResult { shows: number; sessions: number; files: number; failedFiles: number }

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

export async function deleteAccountWithContents(userId: string): Promise<DeletionResult | null> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return null;
  const user = await User.findById(userId);
  if (!user) return null;
  const uid = new mongoose.Types.ObjectId(userId);

  // Connected YouTube and TikTok accounts: tokens revoked at the platform first, then removed (and their posts).
  await revokeAllOf(userId).catch((e: Error) => logger.warn('Revoking connected accounts failed', { error: e.message }));
  // Work made in other people's teams stays with them; teams this account owns pass on.
  await releaseWorkspaces(userId);
  const projects = await Project.find({ userId: uid }).select('_id');
  for (const p of projects) await deleteProjectWithContents(String(p._id), userId);

  const sessions = await Session.find({ userId: uid }).select('_id');
  const sessionIds = sessions.map((s) => s._id);

  const [setups, brands, templates, library] = await Promise.all([
    Setup.find({ userId: uid }).lean(), Brand.find({ userId: uid }).lean(), Template.find({ userId: uid }).lean(),
    Asset.find({ userId: uid }).select('src copies').lean(),
  ]);
  // The asset library holds files nothing refers to any more too (uploaded straight into it).
  const assets = assetKeys([...setups, ...brands, ...templates, ...library]);
  const photo = ownAvatarKey(user.picture);
  if (photo) assets.push(photo);

  const clips = await Clip.find({ userId: uid }).select('s3Key').lean<{ s3Key?: string }[]>();
  const uploads = await MultipartUpload.find({ userId: uid }).select('key uploadId status').lean<{ key: string; uploadId: string; status: string }[]>();
  for (const u of uploads.filter((x) => x.status !== 'completed')) {
    await r2MultipartService.abortUpload(u.uploadId).catch((e: Error) => logger.warn('Abort of unfinished upload failed', { error: e.message }));
  }
  const ours = (k?: string) => (k && k.startsWith('uploads/') ? [k] : []);
  const failedFiles = await removeFiles([...assets, ...clips.flatMap((c) => ours(c.s3Key)), ...uploads.flatMap((u) => ours(u.key))]);

  const backgrounds = await Background.find({ userId: uid }).select('url').lean<{ url: string }[]>();
  for (const b of backgrounds) {
    if (!b.url.startsWith('/uploads/backgrounds/')) continue;
    await unlink(path.join(process.cwd(), b.url.replace(/^\//, ''))).catch(() => undefined);
  }

  // Exports are removed with their recordings above; this catches any left without one.
  await purgeExports({ userId: uid });
  // Podcasts: feeds stop answering, stored episode files, covers and download counts go too.
  await deleteUserPodcasts(uid);

  await Promise.all([
    ChatMessage.deleteMany({ $or: [{ sessionId: { $in: sessionIds } }, { userId: uid }] }),
    Participant.deleteMany({ $or: [{ sessionId: { $in: sessionIds } }, { userId: uid }] }),
    UserSessionScript.deleteMany({ $or: [{ sessionId: { $in: sessionIds } }, { userId: uid }] }),
    Marker.deleteMany({ $or: [{ sessionId: { $in: sessionIds } }, { userId: uid }] }),
    deleteInteract(sessionIds.map(String)),
    deleteBoards(sessionIds.map(String)),
    Session.deleteMany({ userId: uid }),
    Meeting.deleteMany({ userId: uid }),
    Webinar.deleteMany({ userId: uid }),
    Registrant.deleteMany({ userId: uid }),
    Certificate.deleteMany({ userId: uid }),
    Setup.deleteMany({ userId: uid }),
    Brand.deleteMany({ userId: uid }),
    Template.deleteMany({ userId: uid }),
    EditTemplate.deleteMany({ userId: uid }),
    CaptionStyle.deleteMany({ userId: uid }),
    ClipPreset.deleteMany({ userId: uid }),
    Background.deleteMany({ userId: uid }),
    Clip.deleteMany({ userId: uid }),
    ChapterSet.deleteMany({ userId: uid }),
    MetadataDraft.deleteMany({ userId: uid }),
    Edit.deleteMany({ userId: uid }),
    MediaFolder.deleteMany({ userId: uid }),
    Asset.deleteMany({ userId: uid }),
    AssetFolder.deleteMany({ userId: uid }),
    deleteVersions({ userId: uid }),
    deleteSoundFiles(uid),
    LookFile.deleteMany({ userId: uid }),
    MultipartUpload.deleteMany({ userId: uid }),
    deleteNotifications(uid),
    LlmUsage.deleteMany({ userId: uid }),
    Usage.deleteMany({ userId: uid }),
    StreamRun.deleteMany({ userId: uid }),
    // Consent records: theirs as host go; ones they gave in others' sessions stay for that host, anonymised.
    forgetConsentsOf(uid),
    // Review comments and links: on their work they go; written on others' work they stay as "Former member".
    forgetReviewOf(uid),
    // Activity lines they wrote stay with their teams as "Deleted account".
    forgetActivityOf(uid),
    deletePostsOf(uid),
  ]);
  // Their place in other people's sessions (crew lists) goes too.
  await Session.updateMany({ 'crew.userId': uid }, { $pull: { crew: { userId: uid } } });
  await Session.updateMany({ $or: [{ stage: uid }, { stageAsk: uid }] }, { $pull: { stage: uid, stageAsk: uid } });
  await User.deleteOne({ _id: uid });

  const files = assets.length + clips.length + uploads.length - failedFiles;
  logger.info('Account deleted with its contents', { userId, shows: projects.length, sessions: sessionIds.length, files, failedFiles });
  return { shows: projects.length, sessions: sessionIds.length, files, failedFiles };
}
