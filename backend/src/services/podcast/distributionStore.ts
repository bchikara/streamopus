import { Podcast, PodcastEpisode } from '../../models/Podcast';
import { viewingAs } from '../../startup/readOnlyGuard';
import { getSmallObject } from '../r2Service';
import { streamService } from '../streamService';
import { COVER_MAX_BYTES, coverColor } from './cover';
import { buildFeed } from './feedXml';
import { feedProblems } from './feedCheck';
import { feedEpisode, feedShow } from './feedRows';
import { feedEmail } from './emailExposure';
import { validateFeed, type EnclosureProbe } from './feedValidation';
import { distributionView, type DistributionView } from './distributionView';
import { podcastIndexAvailable } from './podcastIndex';
import { liveFilter } from './schedule';
import { podcastUrls, type EpisodeRow, type PodcastRow } from './access';

/**
 * The Distribution tab's data: builds the same feed podcast apps get, checks
 * it (feedCheck.feedProblems and feedValidation.validateFeed), looks at the
 * stored files of the newest few episodes, and reads the cover's colour
 * model once for covers saved before it was recorded at upload.
 */

const PROBE_COUNT = 3;

/** The cover's colour model, read from storage and saved when the row does not have it yet. */
async function coverColorOf(p: PodcastRow): Promise<string | undefined> {
  if (!p.coverKey) return undefined;
  if (p.coverColor) return p.coverColor;
  const bytes = await getSmallObject(p.coverKey, COVER_MAX_BYTES);
  if (!bytes) return undefined;
  const color = coverColor(bytes);
  if (!viewingAs()) await Podcast.updateOne({ _id: p._id }, { $set: { coverColor: color } }, { timestamps: false });
  return color;
}

async function probe(e: EpisodeRow): Promise<EnclosureProbe> {
  const info = e.media.key ? await streamService.getR2FileInfo(e.media.key) : { exists: false, size: 0 };
  return { guid: e.guid, title: e.title, exists: info.exists && info.size > 0, size: info.size, ...(e.media.sizeBytes ? { expected: e.media.sizeBytes } : {}) };
}

export async function distributionOf(p: PodcastRow, base: string, now = new Date()): Promise<DistributionView> {
  const urls = podcastUrls(base, p.slug);
  const episodes = await PodcastEpisode.find({ podcastId: p._id, ...liveFilter(now) }).sort({ publishAt: -1 }).limit(3000).lean<EpisodeRow[]>();
  const xml = buildFeed(feedShow(p, urls, now, now), episodes.map((e) => feedEpisode(e, urls)));
  const [color, probes] = await Promise.all([coverColorOf(p), Promise.all(episodes.slice(0, PROBE_COUNT).map(probe))]);
  const checks = validateFeed({
    show: {
      title: p.title, author: p.author ?? '', description: p.description ?? '', category: p.category ?? '', language: p.language ?? '',
      explicit: Boolean(p.explicit), hasEmail: Boolean(p.ownerEmail?.trim()), emailVisible: feedEmail(p, now) !== undefined, guid: p.guid,
      ...(p.coverKey ? { cover: { type: p.coverType, size: p.coverSize, color } } : {}),
    },
    episodes: episodes.map((e) => ({ guid: e.guid, title: e.title, type: e.media?.type ? String(e.media.type) : undefined, sizeBytes: e.media?.sizeBytes })),
    probes,
    feedProblems: feedProblems(xml),
  });
  return distributionView({
    feedUrl: urls.feed, checks, directories: p.directories ?? [], email: p, funding: p.funding ?? [], txt: p.txt ?? [],
    podcastIndexAvailable: podcastIndexAvailable(), now,
  });
}
