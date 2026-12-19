import { Request, Response } from 'express';
import { enqueueAvatarRender, enqueueAvatarTraining } from '../queues/aiAvatarQueue';
import { createOwnAvatar, deleteOwnAvatar, listAvatars, type Outcome } from '../services/aiAvatar/avatars';
import { avatarMinutesUsed, listVideos, requestVideo } from '../services/aiAvatar/videos';
import { planFor } from '../services/usage';
import { env } from '../config/env';
import { logger } from '../utils/logger';

/**
 * AI avatars (services/aiAvatar/, docs/AI_AVATARS.md). Every route is the
 * caller's own: avatars and videos are per account, never shared.
 *
 * GET    /api/ai-avatars                 {available, provider, consent, own, stock, ownVoices, plan}
 * POST   /api/ai-avatars                 {name, recordingId, trackId?, consent: {agreed, version, signedName}} -> own avatar (training)
 * DELETE /api/ai-avatars/:id             deletes it at the provider, then here (502 when the provider refuses)
 * GET    /api/ai-avatars/videos          the person's avatar videos
 * POST   /api/ai-avatars/videos          {requestKey, projectId, title?, avatar: {kind, id}, voice: {source, id}, script}
 *
 * 503 `ai-unavailable` when no avatar provider is set up; 402 `plan-limit` past the plan's minutes (USAGE_ENFORCE).
 */

const userOf = (req: Request): string => String(req.user?.userId);

function answer<T>(res: Response, out: Outcome<T>, wrap: (v: T) => Record<string, unknown>, okStatus = 200): void {
  if (out.ok) { res.status(okStatus).json({ success: true, ...wrap(out.value) }); return; }
  res.status(out.status).json({ success: false, ...(out.code ? { code: out.code } : {}), message: out.message });
}

function failed(res: Response, what: string, error: unknown): void {
  logger.error(`${what} failed`, error as Error);
  if (!res.headersSent) res.status(500).json({ success: false, message: 'Something went wrong with AI avatars. Try again.' });
}

export const getAvatars = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = userOf(req);
    const [list, plan, used] = await Promise.all([listAvatars(userId), planFor(userId), avatarMinutesUsed(userId)]);
    res.json({ success: true, ...list, plan: { name: plan.name, minutes: plan.avatarMinutes, used, enforced: env.USAGE_ENFORCE } });
  } catch (e) { failed(res, 'getAvatars', e); }
};

export const postAvatar = async (req: Request, res: Response): Promise<void> => {
  try {
    const out = await createOwnAvatar(userOf(req), (req.body ?? {}) as Record<string, unknown>);
    if (out.ok && out.value.status === 'training') await enqueueAvatarTraining(out.value.id);
    answer(res, out, (avatar) => ({ avatar }), 201);
  } catch (e) { failed(res, 'postAvatar', e); }
};

export const removeAvatarModel = async (req: Request, res: Response): Promise<void> => {
  try {
    answer(res, await deleteOwnAvatar(userOf(req), String(req.params.id)), () => ({}));
  } catch (e) { failed(res, 'removeAvatarModel', e); }
};

export const getAvatarVideos = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, videos: await listVideos(userOf(req)) });
  } catch (e) { failed(res, 'getAvatarVideos', e); }
};

export const postAvatarVideo = async (req: Request, res: Response): Promise<void> => {
  try {
    answer(res, await requestVideo(userOf(req), req.body, enqueueAvatarRender), (video) => ({ video }), 202);
  } catch (e) { failed(res, 'postAvatarVideo', e); }
};
