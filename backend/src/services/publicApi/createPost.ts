import { createHash } from 'crypto';
import mongoose from 'mongoose';
import { Clip } from '../../models/Clip';
import { SocialAccount } from '../../models/SocialAccount';
import { SocialPost } from '../../models/SocialPost';
import { createPosts, PostError } from '../social/posts';
import { ApiError } from './errors';
import { postOut, showsFilter } from './reads';
import { Project } from '../../models/Project';
import type { PostRow } from './views';

/**
 * POST /api/v1/posts: a scheduled post from a clip, made exactly as the
 * composer makes it (services/social/posts.ts createPosts, acting as the
 * key's maker): the maker must still be an editor of the clip's workspace
 * and allowed to publish with the account, the clip file must be made, the
 * platform's adapter checks the fields, review state and limits, and at send
 * time runPost checks rights and the source again. Only scheduled times
 * ("at" a time or the next free "queue" time): an integration cannot post
 * instantly, so there is always a window to cancel in Library > Posts.
 * Clip and account must both be in the key's workspace.
 */

type Id = mongoose.Types.ObjectId;

export interface CreatePostInput { clip_id?: unknown; account_id?: unknown; aspect?: unknown; when?: unknown; scheduled_at?: unknown; fields?: unknown }

const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{24}$/i.test(v);

/** The composer's request key for this Idempotency-Key, so even the posts table refuses a second post. */
export const requestKeyOf = (keyId: string, idemKey: string): string => `api${createHash('sha256').update(`${keyId}:${idemKey}`).digest('hex').slice(0, 40)}`;

function readBody(b: CreatePostInput): { clipId: string; accountId: string; when: 'at' | 'queue'; scheduledAt?: string; fields: Record<string, unknown>; aspect?: string } {
  if (!isId(b.clip_id)) throw new ApiError(400, 'invalid_parameter', 'clip_id must be the id of a clip.');
  if (!isId(b.account_id)) throw new ApiError(400, 'invalid_parameter', 'account_id must be the id of a connected account.');
  if (b.when !== 'at' && b.when !== 'queue') throw new ApiError(400, 'invalid_parameter', 'when must be "at" (with scheduled_at) or "queue" (the next free posting time).');
  if (b.when === 'at' && typeof b.scheduled_at !== 'string') throw new ApiError(400, 'invalid_parameter', 'scheduled_at (ISO 8601) is required when when is "at".');
  if (!b.fields || typeof b.fields !== 'object' || Array.isArray(b.fields)) throw new ApiError(400, 'invalid_parameter', 'fields must be an object with the platform\'s post fields.');
  return {
    clipId: b.clip_id, accountId: b.account_id, when: b.when, fields: b.fields as Record<string, unknown>,
    ...(typeof b.scheduled_at === 'string' ? { scheduledAt: b.scheduled_at } : {}), ...(typeof b.aspect === 'string' ? { aspect: b.aspect } : {}),
  };
}

export async function createPostFromClip(ctx: { wsId: Id; makerId: string; keyId: string }, body: CreatePostInput, idemKey: string): Promise<ReturnType<typeof postOut>> {
  const b = readBody(body);
  const clip = await Clip.findById(b.clipId).select('projectId').lean<{ projectId: Id }>();
  const inWs = clip ? await Project.exists({ $and: [await showsFilter(ctx.wsId), { _id: clip.projectId }] }) : null;
  if (!clip || !inWs) throw new ApiError(404, 'not_found', 'No clip with that id in this workspace.');
  const acc = await SocialAccount.findOne({ _id: b.accountId, workspaceId: ctx.wsId }).select('platform').lean<{ platform: string }>();
  if (!acc) throw new ApiError(404, 'not_found', 'No connected account with that id in this workspace.');
  try {
    const made = await createPosts(ctx.makerId, {
      source: { kind: 'clip', id: b.clipId, ...(b.aspect ? { aspect: b.aspect } : {}) }, when: b.when, scheduledAt: b.scheduledAt,
      targets: [{ accountId: b.accountId, [acc.platform]: b.fields }], requestKey: requestKeyOf(ctx.keyId, idemKey),
    });
    const row = await SocialPost.findById(made[0]?.id).select('-sessionSealed').lean<PostRow>();
    if (!row) throw new ApiError(500, 'internal_error', 'The post was not saved. Try again.');
    return postOut(row);
  } catch (e) {
    if (e instanceof PostError) throw new ApiError(e.status, (e.code || (e.status === 404 ? 'not_found' : 'post_refused')).replace(/-/g, '_'), e.message);
    throw e;
  }
}
