import type { EngageCategory } from '../../models/EngageComment';
import type { Http } from '../social/types';

/**
 * Shapes shared by the Engager (services/engage/). Every platform is an
 * adapter over plain REST through an injected `Http`, so the checks run
 * against fakes and nothing here needs the network.
 */

/** Every platform the inbox knows about, available or not. */
export const ENGAGE_PLATFORMS = ['youtube', 'instagram', 'facebook', 'tiktok', 'linkedin', 'x'] as const;
export type EngagePlatform = (typeof ENGAGE_PLATFORMS)[number];

export const ENGAGE_PLATFORM_NAME: Record<EngagePlatform, string> = {
  youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', linkedin: 'LinkedIn', x: 'X',
};

/** One comment as a platform hands it over, before Cue keeps the minimum of it. */
export interface FetchedComment {
  externalId: string;
  threadId: string;
  remoteVideoId: string;
  author: { handle: string; platformId: string };
  text: string;
  writtenAt: Date;
  /** Replies already under it written by the channel itself (the creator's own words, for their voice). */
  ownerReplies: string[];
}

export interface ListPage {
  comments: FetchedComment[];
  nextPage?: string;
  /** Quota units this call cost (YouTube; 0 where the platform does not count). */
  units: number;
}

export interface ListInput {
  /** The connected account's own id on the platform (YouTube channel id, IG user id, FB page id). */
  ownerId: string;
  pageToken?: string;
  /** Platforms that list per post (Instagram, Facebook): the media or post id. */
  mediaId?: string;
}

/** What a platform charges per call, in its own quota units (0 = not counted). */
export interface EngageCosts { list: number; reply: number; hide: number; findReply: number }

export interface EngageAdapter {
  platform: EngagePlatform;
  costs: EngageCosts;
  /** Lists per channel (one call covers every video) or per post. */
  listsBy: 'channel' | 'post';
  list(http: Http, token: string, x: ListInput): Promise<ListPage>;
  reply(http: Http, token: string, threadId: string, text: string): Promise<{ remoteId: string }>;
  /** A reply by the owner with exactly this text already under the thread (an earlier send whose answer was lost), or null. */
  findOwnReply(http: Http, token: string, threadId: string, ownerId: string, text: string): Promise<string | null>;
  /** Takes the comment out of public view on the platform, reversibly where the platform allows. */
  hide(http: Http, token: string, commentId: string): Promise<void>;
}

/** A category and the plain reason for it. */
export interface Classification { category: EngageCategory; reason: string }
