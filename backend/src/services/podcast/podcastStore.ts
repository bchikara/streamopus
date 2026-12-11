import mongoose from 'mongoose';
import { Podcast, PodcastDownload, PodcastEpisode } from '../../models/Podcast';
import { Export, Project, Recording } from '../../models/Project';
import { deleteObject } from '../r2Service';
import { env } from '../../config/env';
import { dailySeries, type DownloadStore } from './downloads';
import { readiness, type Missing } from './feedCheck';
import { isLive, liveFilter } from './schedule';
import { podcastUrls, type EpisodeRow, type PodcastRow } from './access';
import { NOT_TRASHED } from '../../utils/trashRules';

/**
 * The owner's views of a podcast (with its episodes and download counts),
 * the episode sources they can pick, deleting, and the database side of the
 * download counter. Controllers stay thin on top of this.
 */

export const STATS_DAYS = 30;

export interface EpisodeView {
  id: string; guid: string; title: string; notes: string; season?: number; episode?: number; explicit?: boolean;
  status: 'draft' | 'scheduled' | 'published'; live: boolean; publishAt?: string;
  source: { kind: 'export' | 'take'; id: string };
  media: { state: string; sizeBytes?: number; durationSec?: number; error?: string };
  chapters: number; transcript: boolean; downloads: number; enclosureUrl?: string;
  /** Names of the intro and outro added to its sound. */
  bookends?: { intro?: string; outro?: string };
}

export function episodeView(e: EpisodeRow, base: string, slug: string, now = new Date()): EpisodeView {
  const ready = e.media?.state === 'ready';
  return {
    id: String(e._id), guid: e.guid, title: e.title, notes: e.notes ?? '', status: e.status,
    ...(e.season ? { season: e.season } : {}), ...(e.episode ? { episode: e.episode } : {}), ...(typeof e.explicit === 'boolean' ? { explicit: e.explicit } : {}),
    live: isLive({ status: e.status, publishAt: e.publishAt, mediaReady: ready }, now),
    ...(e.publishAt ? { publishAt: e.publishAt.toISOString() } : {}),
    source: { kind: e.source.kind, id: String(e.source.id) },
    media: { state: e.media?.state ?? 'preparing', ...(e.media?.sizeBytes ? { sizeBytes: e.media.sizeBytes } : {}), ...(e.media?.durationSec ? { durationSec: e.media.durationSec } : {}), ...(e.media?.error ? { error: e.media.error } : {}) },
    chapters: e.chapters?.length ?? 0, transcript: Boolean(e.transcript?.vttKey || e.transcript?.srtKey), downloads: e.downloads ?? 0,
    ...(ready ? { enclosureUrl: podcastUrls(base, slug).enclosure(e.guid, e.media.type) } : {}),
    ...(e.bookends ? { bookends: { ...(e.bookends.intro ? { intro: e.bookends.intro.name } : {}), ...(e.bookends.outro ? { outro: e.bookends.outro.name } : {}) } } : {}),
  };
}

export interface PodcastView {
  id: string; title: string; author: string; description: string; category: string; subcategory?: string; language: string;
  explicit: boolean; ownerName?: string; ownerEmail?: string; type: string; website?: string; locked: boolean;
  feedUrl: string; coverUrl?: string; missing: Missing[];
}

export function podcastView(p: PodcastRow, base: string, liveEpisodes: number): PodcastView {
  const urls = podcastUrls(base, p.slug);
  return {
    id: String(p._id), title: p.title, author: p.author ?? '', description: p.description ?? '', category: p.category ?? '',
    ...(p.subcategory ? { subcategory: p.subcategory } : {}), language: p.language, explicit: Boolean(p.explicit),
    ...(p.ownerName ? { ownerName: p.ownerName } : {}), ...(p.ownerEmail ? { ownerEmail: p.ownerEmail } : {}),
    type: p.type, ...(p.website ? { website: p.website } : {}), locked: p.locked !== false, feedUrl: urls.feed,
    ...(p.coverKey ? { coverUrl: `${urls.cover(p.coverType)}?v=${new Date(p.updatedAt).getTime()}` } : {}),
    missing: readiness({ title: p.title, author: p.author ?? '', description: p.description ?? '', hasCover: Boolean(p.coverKey), category: p.category ?? '', language: p.language, ownerEmail: p.ownerEmail, liveEpisodes }),
  };
}

/** How many of the podcast's episodes are in its feed now. */
export const liveCount = (podcastId: mongoose.Types.ObjectId): Promise<number> => PodcastEpisode.countDocuments({ podcastId, ...liveFilter(new Date()) });

/** Counted downloads per day for the last STATS_DAYS days (UTC), zero-filled. */
export async function downloadSeries(podcastId: mongoose.Types.ObjectId, now = new Date()): Promise<Array<{ day: string; count: number }>> {
  const since = new Date(now.getTime() - STATS_DAYS * 86_400_000);
  const rows = await PodcastDownload.aggregate<{ _id: string; count: number }>([
    { $match: { podcastId, at: { $gte: since } } },
    { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$at' } }, count: { $sum: 1 } } },
  ]);
  return dailySeries(rows.map((r) => ({ day: r._id, count: r.count })), Math.min(STATS_DAYS, env.PODCAST_STATS_DAYS), now);
}

/** The database side of the counter: last counted time per listener, and the episode's running total. */
export function mongoDownloadStore(podcastId: mongoose.Types.ObjectId): DownloadStore {
  return {
    async lastAt(episodeId, visitor) {
      const row = await PodcastDownload.findOne({ episodeId, visitor }).sort({ at: -1 }).select('at').lean<{ at: Date }>();
      return row?.at ?? null;
    },
    async add(episodeId, visitor, at) {
      await PodcastDownload.create({ episodeId, podcastId, visitor, at });
      await PodcastEpisode.updateOne({ _id: episodeId }, { $inc: { downloads: 1 } });
    },
  };
}

/** `showId`: the show it belongs to (its intro and outro); `bookends`: an export that already starts with them. */
export interface SourceOption { kind: 'export' | 'take'; id: string; name: string; detail: string; durationSec?: number; at: string; showId: string; bookends?: boolean }

/** What an episode can be made from: the owner's finished MP3/M4A exports, newest first, and their takes. */
export async function sourceOptions(userId: string): Promise<SourceOption[]> {
  const exports = await Export.find({ userId, format: { $in: ['mp3', 'm4a'] }, status: { $in: ['ready', 'completed'] } })
    .select('name format durationSec chapters readyAt createdAt subtitles projectId bookendAt').sort({ createdAt: -1 }).limit(50)
    .lean<Array<{ _id: mongoose.Types.ObjectId; name: string; format: string; durationSec?: number; chapters?: unknown[]; readyAt?: Date; createdAt: Date; subtitles?: { sidecar?: boolean }; projectId: mongoose.Types.ObjectId; bookendAt?: number }>>();
  const shows = await Project.find({ userId }).select('_id').lean<Array<{ _id: mongoose.Types.ObjectId }>>();
  const takes = await Recording.find({ projectId: { $in: shows.map((s) => s._id) }, still: { $exists: false }, ...NOT_TRASHED })
    .select('name duration createdAt projectId').sort({ createdAt: -1 }).limit(50).lean<Array<{ _id: mongoose.Types.ObjectId; name: string; duration?: number; createdAt: Date; projectId: mongoose.Types.ObjectId }>>();
  const extras = (e: { chapters?: unknown[]; subtitles?: { sidecar?: boolean } }) => [e.chapters?.length ? 'chapters' : '', e.subtitles?.sidecar ? 'transcript' : ''].filter(Boolean).join(', ');
  return [
    ...exports.map((e) => ({ kind: 'export' as const, id: String(e._id), name: e.name, detail: `${e.format.toUpperCase()} export${extras(e) ? ` with ${extras(e)}` : ''}`, ...(e.durationSec ? { durationSec: e.durationSec } : {}), at: (e.readyAt ?? e.createdAt).toISOString(), showId: String(e.projectId), ...(typeof e.bookendAt === 'number' ? { bookends: true } : {}) })),
    ...takes.map((t) => ({ kind: 'take' as const, id: String(t._id), name: t.name, detail: 'Take (sound made into an MP3)', ...(t.duration ? { durationSec: t.duration } : {}), at: t.createdAt.toISOString(), showId: String(t.projectId) })),
  ];
}

/** Remove an episode's stored files, rows of its downloads, and the row. */
export async function deleteEpisode(e: EpisodeRow): Promise<void> {
  const keys = [e.media?.key, e.transcript?.srtKey, e.transcript?.vttKey].filter((k): k is string => Boolean(k));
  await Promise.all(keys.map((k) => deleteObject(k)));
  await PodcastDownload.deleteMany({ episodeId: e._id });
  await PodcastEpisode.deleteOne({ _id: e._id });
}

/** Remove a podcast with every episode and file. */
export async function deletePodcast(p: PodcastRow): Promise<void> {
  const episodes = await PodcastEpisode.find({ podcastId: p._id }).lean<EpisodeRow[]>();
  for (const e of episodes) await deleteEpisode(e);
  if (p.coverKey) await deleteObject(p.coverKey);
  await PodcastDownload.deleteMany({ podcastId: p._id });
  await Podcast.deleteOne({ _id: p._id });
}

/** Every podcast of an account (account deletion). */
export async function deleteUserPodcasts(userId: mongoose.Types.ObjectId): Promise<void> {
  const rows = await Podcast.find({ userId }).lean<PodcastRow[]>();
  for (const p of rows) await deletePodcast(p);
}
