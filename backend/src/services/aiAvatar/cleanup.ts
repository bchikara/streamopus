import mongoose from 'mongoose';
import { AiAvatar, type IAiAvatar } from '../../models/AiAvatar';
import { AvatarVideo, type IAvatarVideo } from '../../models/AvatarVideo';
import { AvatarUsage } from '../../models/AvatarUsage';
import { logger } from '../../utils/logger';
import type { AvatarProvider } from '../aiProviders/types';
import { deleteObject } from '../r2Service';
import { avatarProviderOrNull } from './avatars';

/**
 * Account deletion (services/accountDeletion.ts): every own avatar is deleted
 * at the provider first (the face and voice model is biometric data), then
 * every avatar row, every video row, unfinished provider renders and voice
 * audio. Finished videos are takes in the person's shows and go with them.
 *
 * If the provider refuses a delete, AvatarDeletionRefusal stops the account
 * deletion before anything else is removed (like a subscription Stripe will
 * not cancel), so the rows that point at the model are never lost. If
 * avatars are no longer set up on this server at all, the provider ids are
 * logged for the team to remove by hand and deletion goes on.
 */

export class AvatarDeletionRefusal extends Error {
  readonly status = 502;
  constructor() {
    super('We could not delete your AI avatar at our avatar provider, so nothing was deleted. Try again in a minute.');
    this.name = 'AvatarDeletionRefusal';
  }
}

/** Step 1, before anything else of the account goes: the models at the provider. Throws AvatarDeletionRefusal. */
export async function deleteProviderAvatarsOf(userId: string, provider: AvatarProvider | null = avatarProviderOrNull()): Promise<number> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return 0;
  const own = await AiAvatar.find({ userId, providerAvatarId: { $exists: true } }).select('providerAvatarId provider').lean<IAiAvatar[]>();
  if (!own.length) return 0;
  if (!provider) {
    logger.error('Account deleted with AI avatars while avatars are not set up; delete them at the provider by hand', { userId, avatars: own.map((a) => `${a.provider}:${a.providerAvatarId}`) });
    return 0;
  }
  for (const a of own) {
    try { await provider.deleteAvatar(String(a.providerAvatarId)); } catch (e) {
      logger.error('Avatar delete at the provider failed during account deletion', { userId, error: (e as Error).message });
      throw new AvatarDeletionRefusal();
    }
  }
  return own.length;
}

/** Step 2, with the account's other rows: unfinished renders and voice audio, then the rows. */
export async function forgetAvatarsOf(userId: string, provider: AvatarProvider | null = avatarProviderOrNull()): Promise<void> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return;
  const videos = await AvatarVideo.find({ userId }).select('providerVideoId audioKey status').lean<IAvatarVideo[]>();
  for (const v of videos) {
    if (v.providerVideoId && provider && v.status !== 'ready') await provider.deleteVideo(v.providerVideoId).catch((e: Error) => logger.warn('Provider video not deleted', { error: e.message }));
    if (v.audioKey) await deleteObject(v.audioKey);
  }
  await Promise.all([AvatarVideo.deleteMany({ userId }), AiAvatar.deleteMany({ userId }), AvatarUsage.deleteMany({ userId })]);
}
