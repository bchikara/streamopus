import mongoose from 'mongoose';
import { SocialPost } from '../../models/SocialPost';
import { Podcast, PodcastEpisode } from '../../models/Podcast';
import { NOT_TRASHED } from '../../utils/trashRules';
import { extOf } from '../../utils/contentExportRules';
import type { Collector } from './collect';
import type { ExportPlanScope } from './types';

/**
 * The parts of an export that are not one take: the posts made in Cue (as
 * JSON, with what was posted where and its latest results) and, for a
 * person's own export, their podcasts with every episode's sound file and
 * words. Secrets stay out: a post's sealed upload session and request keys.
 */

type Id = mongoose.Types.ObjectId;
const MAX_POSTS = 20_000;

const PLATFORM_FIELDS = ['youtube', 'tiktok', 'instagram', 'facebook', 'linkedin', 'x'] as const;

function postOut(p: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: String(p._id), platform: p.platform, account: p.accountName, status: p.status, url: p.url ?? null,
    source: p.source, scheduledAt: p.scheduledAt ?? null, publishedAt: p.publishedAt ?? null, createdAt: p.createdAt,
    aiDisclosure: p.aiDisclosure ?? null, error: p.error ?? null, notes: p.notes ?? [],
    results: (p.metrics as { latest?: unknown } | undefined)?.latest ?? null,
  };
  for (const f of PLATFORM_FIELDS) if (p[f]) out[f] = p[f];
  return out;
}

async function addPosts(c: Collector, scope: ExportPlanScope): Promise<void> {
  const rows = await SocialPost.find(scope.postFilter).select('-sessionSealed -requestKey').sort({ createdAt: 1 }).limit(MAX_POSTS).lean<Array<Record<string, unknown>>>();
  if (rows.length) c.text([], 'posts.json', 'json', JSON.stringify(rows.map(postOut), null, 2));
}

interface EpisodeLean { _id: Id; title: string; notes?: string; status: string; publishAt?: Date; publishedAt?: Date; season?: number; episode?: number; media?: { key?: string; sizeBytes?: number; type?: string; durationSec?: number }; chapters?: unknown[] }

async function addPodcasts(c: Collector, userId: string): Promise<void> {
  const podcasts = await Podcast.find({ userId: new mongoose.Types.ObjectId(userId) }).select('title author description').lean<Array<{ _id: Id; title: string; author?: string; description?: string }>>();
  for (const p of podcasts) {
    const dir = c.dir(['podcasts'], p.title);
    const episodes = await PodcastEpisode.find({ podcastId: p._id, ...NOT_TRASHED }).select('title notes status publishAt publishedAt season episode media chapters').sort({ createdAt: 1 }).lean<EpisodeLean[]>();
    for (const e of episodes) {
      if (e.media?.key) await c.object(dir, `${e.title}.${extOf(e.media.key, 'mp3')}`, 'podcast-episode', e.media.key, e.media.sizeBytes);
    }
    const list = episodes.map((e) => ({ id: String(e._id), title: e.title, notes: e.notes ?? '', status: e.status, publishAt: e.publishAt ?? null, publishedAt: e.publishedAt ?? null, season: e.season ?? null, episode: e.episode ?? null, durationSec: e.media?.durationSec ?? null, chapters: e.chapters ?? [] }));
    c.text(dir, 'podcast.json', 'json', JSON.stringify({ title: p.title, author: p.author ?? '', description: p.description ?? '', episodes: list }, null, 2));
  }
}

export async function extraFiles(c: Collector, scope: ExportPlanScope): Promise<void> {
  await addPosts(c, scope);
  if (scope.podcastsOf) await addPodcasts(c, scope.podcastsOf);
}
