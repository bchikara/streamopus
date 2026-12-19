import mongoose from 'mongoose';
import type { Request } from 'express';
import { Podcast, PodcastEpisode, type IPodcast, type IPodcastEpisode } from '../../models/Podcast';
import { env } from '../../config/env';
import { publicBaseOf } from '../../config/secrets';
import { NOT_TRASHED } from '../../utils/trashRules';

/**
 * Who may change a podcast, and the public addresses of its feed and files.
 * Every owner call goes through `ownedPodcast` / `ownedEpisode`, so when team
 * workspaces land (services/workspaceAccess.ts) the rule widens here, once.
 * Anything that is not the caller's is null (the routes answer 404).
 */

export type PodcastRow = IPodcast & { _id: mongoose.Types.ObjectId };
export type EpisodeRow = IPodcastEpisode & { _id: mongoose.Types.ObjectId };

const validId = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);

/** The podcast when the caller may manage it. */
export async function ownedPodcast(id: unknown, userId: string): Promise<PodcastRow | null> {
  if (!validId(id) || !validId(userId)) return null;
  return Podcast.findOne({ _id: id, userId }).lean<PodcastRow>();
}

/** The episode when the caller may manage its podcast. */
export async function ownedEpisode(podcastId: unknown, episodeId: unknown, userId: string): Promise<EpisodeRow | null> {
  if (!validId(episodeId)) return null;
  const podcast = await ownedPodcast(podcastId, userId);
  if (!podcast) return null;
  return PodcastEpisode.findOne({ _id: episodeId, podcastId: podcast._id, ...NOT_TRASHED }).lean<EpisodeRow>();
}

/** Where the API is reached from outside: PUBLIC_API_URL; outside production, else the address this request came in on (config/secrets.ts). */
export function publicBase(req: Request): string {
  return publicBaseOf(env.PUBLIC_API_URL, env.NODE_ENV === 'production', { protocol: req.protocol, host: req.get('host') });
}

const EXT: Record<string, string> = { 'audio/mpeg': 'mp3', 'audio/x-m4a': 'm4a', 'audio/mp4': 'm4a', 'image/jpeg': 'jpg', 'image/png': 'png' };
export const extOf = (type: string | undefined): string => EXT[type ?? ''] ?? 'bin';

/** The stable public addresses (only the random slug and guids, never database ids). */
export const podcastUrls = (base: string, slug: string) => {
  const root = `${base}/api/pod/${encodeURIComponent(slug)}`;
  return {
    feed: `${root}/feed.xml`,
    cover: (type: string | undefined) => `${root}/cover.${extOf(type)}`,
    enclosure: (guid: string, type: string | undefined) => `${root}/e/${encodeURIComponent(guid)}.${extOf(type)}`,
    chapters: (guid: string) => `${root}/e/${encodeURIComponent(guid)}/chapters.json`,
    transcript: (guid: string, ext: 'vtt' | 'srt') => `${root}/e/${encodeURIComponent(guid)}/transcript.${ext}`,
  };
};

/** Where an episode's files are stored. */
export const storageKeys = (podcastId: string, guid: string) => ({
  audio: (type: string | undefined) => `podcasts/${podcastId}/${guid}.${extOf(type)}`,
  srt: `podcasts/${podcastId}/${guid}.srt`,
  vtt: `podcasts/${podcastId}/${guid}.vtt`,
});
export const coverKey = (podcastId: string, type: string): string => `podcasts/${podcastId}/cover-${Date.now()}.${extOf(type)}`;
