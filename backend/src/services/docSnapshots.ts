import mongoose from 'mongoose';
import type { ISetup } from '../models/Setup';
import type { IWebinar } from '../models/Webinar';
import type { ISocialPost } from '../models/SocialPost';
import type { DocRef } from './docVersions';
import { platforms } from './social/platformRegistry';
import { pageOf } from '../utils/webinarPageRules';
import type { PostSnapshot, SetupSnapshot, WebinarPageSnapshot } from '../utils/docVersionDiff';

/**
 * What version history keeps of each document (services/docVersions.ts):
 * a setup's scenes, name, quality and brand kit (never its destinations:
 * stream keys are not history), a post's words and time, a webinar's page
 * address, brand kit and page design.
 */

type Id = mongoose.Types.ObjectId;

export const setupSnapshot = (s: ISetup): SetupSnapshot => ({
  name: s.name, quality: s.quality, brandId: s.brandId ? String(s.brandId) : null,
  scenes: JSON.parse(JSON.stringify(Array.isArray(s.scenes) ? s.scenes : [])),
});
export const setupRef = (s: ISetup): DocRef => ({ kind: 'setup', docId: s._id as Id, workspaceId: s.workspaceId ?? null, ownerId: String(s.userId) });

export function postSnapshot(post: ISocialPost): PostSnapshot {
  const adapter = platforms.get(post.platform);
  return { fields: JSON.parse(JSON.stringify(adapter ? adapter.summary(post).fields : {})), scheduledAt: post.scheduledAt ? post.scheduledAt.toISOString() : null };
}
export const postRef = (p: ISocialPost): DocRef => ({ kind: 'post', docId: p._id as Id, workspaceId: p.workspaceId, ownerId: String(p.userId) });

export const pageSnapshot = (w: Pick<IWebinar, 'slug' | 'brandId' | 'page'> | null): WebinarPageSnapshot => ({
  slug: w?.slug ?? null, brandId: w?.brandId ? String(w.brandId) : null, page: JSON.parse(JSON.stringify(pageOf(w?.page))),
});
