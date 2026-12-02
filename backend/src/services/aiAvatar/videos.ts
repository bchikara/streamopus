import mongoose from 'mongoose';
import { env } from '../../config/env';
import { AiAvatar, type IAiAvatar } from '../../models/AiAvatar';
import { AvatarVideo, type IAvatarVideo } from '../../models/AvatarVideo';
import { estimateMinutes, parseVideoRequest, planRefusal } from '../../utils/avatarRules';
import { configured } from '../aiProviders';
import { VOICE_OPTIONS } from '../aiVoiceService';
import { planFor } from '../usage';
import { canInProject } from '../workspaceAccess';
import { avatarProviderOrNull, NOT_SET_UP, stockAvatars, type Outcome } from './avatars';

/**
 * "Make a video from text with your avatar": the request, the plan gate and
 * the list. The work itself is queued (queues/aiAvatarQueue.ts ->
 * render.ts). Same requestKey twice = the same video, never a second render.
 */

const monthStart = (d = new Date()): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));

/** Avatar minutes billed this calendar month (UTC): made ones at their length, ones on their way at the estimate. */
export async function avatarMinutesUsed(userId: string): Promise<number> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return 0;
  const [row] = await AvatarVideo.aggregate<{ m: number }>([
    { $match: { userId: new mongoose.Types.ObjectId(userId), createdAt: { $gte: monthStart() }, status: { $ne: 'failed' } } },
    { $group: { _id: null, m: { $sum: '$minutes' } } },
  ]);
  return row?.m ?? 0;
}

/** Why the plan refuses this many minutes, or null. Only when USAGE_ENFORCE is on, like every other limit. */
export async function refuseAvatar(userId: string, needMinutes: number): Promise<string | null> {
  if (!env.USAGE_ENFORCE) return null;
  const [plan, used] = await Promise.all([planFor(userId), avatarMinutesUsed(userId)]);
  return planRefusal(plan, used, needMinutes);
}

export interface VideoView {
  id: string; title: string; status: IAvatarVideo['status']; progress: number; avatar: { kind: 'own' | 'stock'; name: string };
  voice: 'avatar' | 'cue'; minutes: number; recordingId?: string; projectId: string; durationSec?: number; error?: string; createdAt: string;
  aiGenerated: true;
}

export function videoView(v: IAvatarVideo): VideoView {
  return {
    id: String(v._id), title: v.title, status: v.status, progress: v.status === 'ready' ? 1 : v.progress,
    avatar: { kind: v.avatar.kind, name: v.avatar.name }, voice: v.voice.source === 'cue' ? 'cue' : 'avatar', minutes: v.minutes,
    projectId: String(v.projectId), ...(v.recordingId ? { recordingId: String(v.recordingId) } : {}),
    ...(v.durationSec ? { durationSec: v.durationSec } : {}), ...(v.error ? { error: v.error } : {}),
    createdAt: new Date(v.createdAt).toISOString(), aiGenerated: true,
  };
}

export async function listVideos(userId: string): Promise<VideoView[]> {
  const rows = await AvatarVideo.find({ userId }).sort({ createdAt: -1 }).limit(100).lean<IAvatarVideo[]>();
  return rows.map(videoView);
}

const isDuplicate = (e: unknown): boolean => (e as { code?: number }).code === 11000;

type AvatarPick = { kind: 'own' | 'stock'; id: string; name: string };

/** The avatar asked for: the person's own and ready, or one of the provider's stock presenters. */
async function pickAvatar(userId: string, kind: 'own' | 'stock', id: string): Promise<Outcome<AvatarPick>> {
  if (kind === 'own') {
    const own = await AiAvatar.findOne({ _id: id, userId }).select('name status providerAvatarId').lean<IAiAvatar>();
    if (!own) return { ok: false, status: 404, message: 'That avatar was not found.' };
    if (own.status !== 'ready' || !own.providerAvatarId) return { ok: false, status: 409, code: 'avatar-not-ready', message: 'Your avatar is still being made. It can speak once it is ready.' };
    return { ok: true, value: { kind, id: own.providerAvatarId, name: own.name } };
  }
  const provider = avatarProviderOrNull();
  const stock = provider ? await stockAvatars(provider) : [];
  const hit = stock.find((s) => s.id === id);
  if (stock.length && !hit) return { ok: false, status: 404, message: 'That presenter is not offered any more. Pick another.' };
  return { ok: true, value: { kind, id, name: hit?.name ?? 'Presenter' } };
}

function voiceProblem(source: 'provider' | 'cue', id: string, ownVoices: boolean): Outcome<null> | null {
  if (source === 'provider') return ownVoices && id === 'avatar' ? null : { ok: false, status: 400, message: 'Pick a voice.' };
  if (!VOICE_OPTIONS.some((v) => v.id === id)) return { ok: false, status: 400, message: 'Pick a voice.' };
  if (!configured('tts')) return { ok: false, status: 503, code: 'ai-unavailable', message: 'AI voices are not set up on this server yet. Use the avatar\'s own voice.' };
  return null;
}

/**
 * Asks for a video. Checks, in order: avatars set up, the same request seen
 * before (returned as is), the show, the avatar, the voice, the plan. Then
 * one row and one job.
 */
export async function requestVideo(userId: string, body: unknown, enqueue: (id: string) => Promise<unknown>): Promise<Outcome<VideoView>> {
  const provider = avatarProviderOrNull();
  if (!provider) return { ok: false, status: 503, code: 'ai-unavailable', message: NOT_SET_UP };
  const parsed = parseVideoRequest(body);
  if (!parsed.ok) return { ok: false, status: 400, message: parsed.message };
  const input = parsed.value;
  const seen = await AvatarVideo.findOne({ userId, requestKey: input.requestKey });
  if (seen) return { ok: true, value: videoView(seen) };
  if (!(await canInProject(userId, input.projectId, 'edit'))) return { ok: false, status: 404, message: 'That show was not found.' };
  const avatar = await pickAvatar(userId, input.avatar.kind, input.avatar.id);
  if (!avatar.ok) return avatar;
  const voice = voiceProblem(input.voice.source, input.voice.id, provider.ownVoices);
  if (voice && !voice.ok) return voice;
  const minutes = estimateMinutes(input.script);
  const refusal = await refuseAvatar(userId, minutes);
  if (refusal) return { ok: false, status: 402, code: 'plan-limit', message: refusal };
  try {
    const row = await AvatarVideo.create({
      userId, projectId: input.projectId, requestKey: input.requestKey, title: input.title, avatar: avatar.value,
      voice: input.voice, script: input.script, provider: provider.id, status: 'queued', progress: 0, minutes, beatAt: new Date(),
    });
    await enqueue(String(row._id));
    return { ok: true, value: videoView(row) };
  } catch (e) {
    if (!isDuplicate(e)) throw e;
    const again = await AvatarVideo.findOne({ userId, requestKey: input.requestKey });
    if (!again) throw e;
    return { ok: true, value: videoView(again) };
  }
}
