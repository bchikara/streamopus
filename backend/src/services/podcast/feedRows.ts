import type { FeedEpisode, FeedShow } from './feedXml';
import { feedEmail } from './emailExposure';
import type { EpisodeRow, PodcastRow, podcastUrls } from './access';

/**
 * Database rows to what the feed builder takes (feedXml.ts). Shared by the
 * public feed (controllers/podcastFeedController.ts) and the Distribution
 * checks, which build the same feed to look for problems.
 */

type Urls = ReturnType<typeof podcastUrls>;

export const pubDateOf = (e: EpisodeRow): Date => e.publishedAt ?? e.publishAt ?? e.createdAt;

export function feedEpisode(e: EpisodeRow, urls: Urls): FeedEpisode {
  const t = e.transcript;
  return {
    guid: e.guid, title: e.title, notes: e.notes ?? '', season: e.season, episode: e.episode, explicit: e.explicit,
    publishedAt: pubDateOf(e), enclosureUrl: urls.enclosure(e.guid, e.media.type), type: String(e.media.type),
    sizeBytes: e.media.sizeBytes ?? 0, durationSec: e.media.durationSec ?? 0,
    ...(e.chapters?.length ? { chaptersUrl: urls.chapters(e.guid) } : {}),
    transcripts: [
      ...(t?.vttKey ? [{ url: urls.transcript(e.guid, 'vtt'), type: 'text/vtt' as const, language: t.language }] : []),
      ...(t?.srtKey ? [{ url: urls.transcript(e.guid, 'srt'), type: 'application/x-subrip' as const, language: t.language }] : []),
    ],
  };
}

export function feedShow(p: PodcastRow, urls: Urls, updatedAt: Date, now = new Date()): FeedShow {
  return {
    title: p.title, author: p.author ?? '', description: p.description ?? '', language: p.language, explicit: Boolean(p.explicit),
    category: p.category ?? '', subcategory: p.subcategory || undefined, ownerName: p.ownerName, ownerEmail: feedEmail(p, now),
    type: p.type, website: p.website || undefined, guid: p.guid, locked: p.locked !== false,
    coverUrl: p.coverKey ? `${urls.cover(p.coverType)}?v=${new Date(p.updatedAt).getTime()}` : undefined, feedUrl: urls.feed, updatedAt,
    funding: (p.funding ?? []).map((f) => ({ url: f.url, text: f.text })), txt: (p.txt ?? []).map((t) => ({ purpose: t.purpose || undefined, value: t.value })),
  };
}
