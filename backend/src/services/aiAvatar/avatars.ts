import mongoose from 'mongoose';
import { AiAvatar, type IAiAvatar } from '../../models/AiAvatar';
import { Project, Recording } from '../../models/Project';
import { Track } from '../../models/Track';
import { logger } from '../../utils/logger';
import { CONSENT_VERSION, MAX_CLIP_SEC, MAX_OWN_AVATARS, MIN_CLIP_SEC, NAME_MAX, consentText, parseConsent } from '../../utils/avatarRules';
import { env } from '../../config/env';
import { planFor } from '../usage';
import { aiRegistry } from '../aiProviders';
import type { AvatarJobState, AvatarProvider, StockAvatar } from '../aiProviders/types';
import { getPresignedDownloadUrl } from '../r2Service';
import { comingSoon } from '../../utils/comingSoon';

/**
 * A person's own avatar: made only from a clip of the account owner, after
 * they agreed to the statement (utils/avatarRules.ts consentText) and typed
 * their name. The clip must be a camera track of a take in a show the
 * account owns, recorded or uploaded by that same account (Track.participantId),
 * so nobody can make an avatar from a guest's tracks or a teammate's upload.
 * Training runs at the provider and is polled by queues/aiAvatarQueue.ts.
 */

type Id = mongoose.Types.ObjectId;
export type Outcome<T> = { ok: true; value: T } | { ok: false; status: number; code?: string; message: string };

/** The provider, or null when avatars are off on this server. */
export const avatarProviderOrNull = (): AvatarProvider | null => aiRegistry().avatar;
export const NOT_SET_UP = comingSoon('AI avatars', true);
const notSetUp = <T>(): Outcome<T> => ({ ok: false, status: 503, code: 'ai-unavailable', message: NOT_SET_UP });

export interface AvatarView {
  id: string; kind: 'own' | 'stock'; name: string; status: 'training' | 'ready' | 'failed';
  previewImageUrl?: string; error?: string; createdAt?: string; consent?: { signedName: string; agreedAt: string; version: string };
}

export function ownView(a: Pick<IAiAvatar, '_id' | 'name' | 'status' | 'error' | 'createdAt' | 'consent'>): AvatarView {
  return {
    id: String(a._id), kind: 'own', name: a.name, status: a.status, ...(a.error ? { error: a.error } : {}),
    createdAt: new Date(a.createdAt).toISOString(),
    consent: { signedName: a.consent.signedName, agreedAt: new Date(a.consent.agreedAt).toISOString(), version: a.consent.version },
  };
}

const stockView = (s: StockAvatar): AvatarView => ({ id: s.id, kind: 'stock', name: s.name, status: 'ready', ...(s.previewImageUrl ? { previewImageUrl: s.previewImageUrl } : {}) });

const STOCK_MS = 10 * 60_000;
let stockCache: { at: number; list: StockAvatar[] } | null = null;

/** The provider's stock presenters, kept 10 minutes; an empty list when the provider cannot be reached. */
export async function stockAvatars(provider: AvatarProvider): Promise<StockAvatar[]> {
  if (stockCache && Date.now() - stockCache.at < STOCK_MS) return stockCache.list;
  try {
    const list = await provider.stockAvatars();
    stockCache = { at: Date.now(), list };
    return list;
  } catch (e) {
    logger.warn('Stock avatars could not be read', { error: (e as Error).message });
    return [];
  }
}

export interface AvatarsAnswer { available: boolean; provider: string | null; consent: { version: string; text: string } | null; own: AvatarView[]; stock: AvatarView[]; ownVoices: boolean }

export async function listAvatars(userId: string): Promise<AvatarsAnswer> {
  const provider = avatarProviderOrNull();
  const own = await AiAvatar.find({ userId }).sort({ createdAt: -1 }).lean<IAiAvatar[]>();
  return {
    available: Boolean(provider), provider: provider?.label ?? null,
    consent: provider ? { version: CONSENT_VERSION, text: consentText(provider.label) } : null,
    own: own.map(ownView), stock: provider ? (await stockAvatars(provider)).map(stockView) : [], ownVoices: provider?.ownVoices ?? false,
  };
}

interface ClipTrack { _id: Id; recordingId: Id; participantId?: Id; type: string; s3Key?: string; duration?: number; status?: string }

/** The camera track of a take the account owns and recorded itself, long enough to train from. */
async function ownClip(userId: string, recordingId: unknown, trackId: unknown): Promise<Outcome<ClipTrack>> {
  const bad = (message: string): Outcome<ClipTrack> => ({ ok: false, status: 400, message });
  if (typeof recordingId !== 'string' || !mongoose.Types.ObjectId.isValid(recordingId)) return bad('Pick the clip of you to make the avatar from.');
  const rec = await Recording.findById(recordingId).select('projectId').lean<{ projectId: Id }>();
  const show = rec ? await Project.findById(rec.projectId).select('userId').lean<{ userId?: Id }>() : null;
  if (!rec || String(show?.userId) !== userId) return { ok: false, status: 404, message: 'That clip was not found.' };
  const filter: Record<string, unknown> = { recordingId: new mongoose.Types.ObjectId(recordingId), type: 'video', participantId: new mongoose.Types.ObjectId(userId) };
  if (typeof trackId === 'string' && mongoose.Types.ObjectId.isValid(trackId)) filter._id = trackId;
  const track = await Track.findOne(filter).select('recordingId participantId type s3Key duration status').lean<ClipTrack>();
  if (!track?.s3Key) return { ok: false, status: 403, code: 'not-own-likeness', message: 'Only a video of you, recorded or added by you, can become your avatar.' };
  const d = Number(track.duration ?? 0);
  if (d > 0 && (d < MIN_CLIP_SEC || d > MAX_CLIP_SEC)) return bad(`Use a clip between ${MIN_CLIP_SEC} seconds and ${MAX_CLIP_SEC / 60} minutes long.`);
  return { ok: true, value: track };
}

/** Training an avatar costs at the provider: not on a plan without avatar minutes (only when USAGE_ENFORCE is on, like every limit). */
async function planGate(userId: string): Promise<Outcome<never> | null> {
  if (!env.USAGE_ENFORCE) return null;
  const plan = await planFor(userId);
  if (plan.avatarMinutes > 0) return null;
  return { ok: false, status: 402, code: 'plan-limit', message: `AI avatars are not included in the ${plan.name} plan.` };
}

const TRAINING_REFUSED: Outcome<never> = { ok: false, status: 409, code: 'avatar-training', message: 'One avatar is already being made. Wait for it to finish.' };

/**
 * The total cap, checked after the new row is written. A new row is always
 * 'training', and the database holds one training row per person
 * (models/AiAvatar.ts one_training_per_user, MAX_TRAINING = 1), so rows are
 * written one at a time and this count cannot be raced past.
 */
async function overCap(userId: string): Promise<Outcome<never> | null> {
  if (await AiAvatar.countDocuments({ userId }) <= MAX_OWN_AVATARS) return null;
  return { ok: false, status: 409, code: 'avatar-limit', message: `You can keep ${MAX_OWN_AVATARS} avatars of yourself. Delete one to make another.` };
}

const isDuplicate = (e: unknown): boolean => (e as { code?: number }).code === 11000;

/**
 * Makes an own avatar. Consent first (nothing is sent without it), then the
 * clip (own likeness only), then the provider gets a 24 h signed link to it.
 */
export async function createOwnAvatar(userId: string, body: Record<string, unknown>): Promise<Outcome<AvatarView>> {
  const provider = avatarProviderOrNull();
  if (!provider) return notSetUp();
  const consent = parseConsent(body.consent);
  if (!consent.ok) return { ok: false, status: 400, code: 'consent-required', message: consent.message };
  const name = (typeof body.name === 'string' ? body.name.trim() : '').slice(0, NAME_MAX) || 'My avatar';
  const gate = await planGate(userId);
  if (gate) return gate;
  const clip = await ownClip(userId, body.recordingId, body.trackId);
  if (!clip.ok) return clip;
  let row: IAiAvatar;
  try {
    row = await AiAvatar.create({
      userId, name, provider: provider.id, status: 'training',
      consent: {
        text: consentText(provider.label), version: consent.value.version, signedName: consent.value.signedName, agreedAt: new Date(),
        recordingId: clip.value.recordingId, trackId: clip.value._id, clipKey: clip.value.s3Key,
      },
    });
  } catch (e) {
    if (isDuplicate(e)) return TRAINING_REFUSED;
    throw e;
  }
  const over = await overCap(userId);
  if (over) { await AiAvatar.deleteOne({ _id: row._id }); return over; }
  try {
    const link = await getPresignedDownloadUrl(String(clip.value.s3Key), 24 * 3600);
    const { providerAvatarId } = await provider.trainAvatar({ name, trainingVideoUrl: link });
    row.providerAvatarId = providerAvatarId;
    await row.save();
  } catch (e) {
    row.status = 'failed';
    row.error = 'The avatar provider did not accept the clip. Try again in a minute.';
    await row.save();
    logger.warn('Avatar training request failed', { avatarId: String(row._id), error: (e as Error).message });
  }
  return { ok: true, value: ownView(row) };
}

/** Training normally takes hours; past this the avatar is marked failed. */
const TRAIN_GIVE_UP_MS = 48 * 3600_000;

/** One look at a training avatar. 'again' = still training. */
export async function trainTurn(avatarId: string): Promise<'again' | 'done'> {
  const provider = avatarProviderOrNull();
  const row = await AiAvatar.findById(avatarId);
  if (!row || row.status !== 'training' || !row.providerAvatarId || !provider) return 'done';
  const state = await provider.avatarStatus(row.providerAvatarId).catch((e: Error): AvatarJobState => {
    logger.warn('Avatar training status could not be read', { avatarId, error: e.message });
    return { state: 'pending' };
  });
  row.checkedAt = new Date();
  if (state.state === 'pending' && Date.now() - row.createdAt.getTime() > TRAIN_GIVE_UP_MS) {
    row.status = 'failed';
    row.error = 'The avatar provider did not finish in two days. Delete it and try again.';
    await row.save();
    return 'done';
  }
  if (state.state === 'pending') { await row.save(); return 'again'; }
  if (state.state === 'ready') row.status = 'ready';
  else { row.status = 'failed'; row.error = state.message.slice(0, 300); }
  await row.save();
  return 'done';
}

/**
 * Deletes an own avatar: at the provider first (the face and voice model),
 * then here. If the provider refuses, nothing is deleted here, so the row
 * still points at what must be removed.
 */
export async function deleteOwnAvatar(userId: string, avatarId: string): Promise<Outcome<null>> {
  if (!mongoose.Types.ObjectId.isValid(avatarId)) return { ok: false, status: 404, message: 'Avatar not found.' };
  const row = await AiAvatar.findOne({ _id: avatarId, userId });
  if (!row) return { ok: false, status: 404, message: 'Avatar not found.' };
  if (row.providerAvatarId) {
    const provider = avatarProviderOrNull();
    if (!provider) return { ok: false, status: 503, code: 'ai-unavailable', message: `${comingSoon('AI avatars', true)} The avatar cannot be removed there until then. Nothing was deleted.` };
    try { await provider.deleteAvatar(row.providerAvatarId); } catch (e) {
      logger.warn('Avatar delete at the provider failed', { avatarId, error: (e as Error).message });
      return { ok: false, status: 502, message: 'The avatar provider did not delete it, so nothing was deleted. Try again in a minute.' };
    }
  }
  await AiAvatar.deleteOne({ _id: row._id });
  return { ok: true, value: null };
}
