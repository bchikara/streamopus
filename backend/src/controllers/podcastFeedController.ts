import { Request, Response } from 'express';
import { createHash } from 'crypto';
import { Podcast, PodcastEpisode } from '../models/Podcast';
import { streamService, sendStream } from '../services/streamService';
import { env } from '../config/env';
import { buildFeed, type FeedEpisode, type FeedShow } from '../services/podcast/feedXml';
import { countDownload } from '../services/podcast/downloads';
import { isLive, liveFilter } from '../services/podcast/schedule';
import { podcastChapters, PODCAST_CHAPTERS_TYPE } from '../services/export/podcastChapters';
import { podcastUrls, publicBase, type EpisodeRow, type PodcastRow } from '../services/podcast/access';
import { mongoDownloadStore } from '../services/podcast/podcastStore';
import { logger } from '../utils/logger';

/**
 * The public side of podcast hosting, no sign-in (/api/pod/:slug/...): the
 * RSS feed, the cover, each episode's audio (Content-Length, byte ranges,
 * HEAD, the download counter), chapters JSON and transcripts. Only episodes
 * in the feed are served; anything else is a plain 404. Readable from any
 * site (podcast web players fetch chapters and transcripts with CORS).
 */

const SLUG = /^[A-Za-z0-9_-]{8,32}$/;
const GUID = /^[0-9a-f-]{36}$/;
const FEED_MAX_AGE = 300;
const FILE_MAX_AGE = 86_400;

const notFound = (res: Response) => { res.status(404).type('text/plain').send('Not found'); };

function openHeaders(res: Response): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.removeHeader('Access-Control-Allow-Credentials');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
}

async function podcastOf(slug: unknown): Promise<PodcastRow | null> {
  if (typeof slug !== 'string' || !SLUG.test(slug)) return null;
  return Podcast.findOne({ slug }).lean<PodcastRow>();
}

/** The episode when it is in the feed right now. */
async function liveEpisode(p: PodcastRow, guid: unknown): Promise<EpisodeRow | null> {
  if (typeof guid !== 'string' || !GUID.test(guid)) return null;
  const e = await PodcastEpisode.findOne({ podcastId: p._id, guid }).lean<EpisodeRow>();
  if (!e || !isLive({ status: e.status, publishAt: e.publishAt, mediaReady: e.media?.state === 'ready' }, new Date())) return null;
  return e;
}

/** 304 when the client's copy is current (ETag first, then the date). */
function notModified(req: Request, res: Response, etag: string, lastModified: Date): boolean {
  res.setHeader('ETag', etag);
  res.setHeader('Last-Modified', lastModified.toUTCString());
  const match = req.headers['if-none-match'];
  if (match) return match.split(',').map((s) => s.trim()).includes(etag);
  const since = Date.parse(String(req.headers['if-modified-since'] ?? ''));
  return Number.isFinite(since) && Math.floor(lastModified.getTime() / 1000) <= Math.floor(since / 1000);
}

const pubDateOf = (e: EpisodeRow): Date => e.publishedAt ?? e.publishAt ?? e.createdAt;

function feedEpisode(e: EpisodeRow, urls: ReturnType<typeof podcastUrls>): FeedEpisode {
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

function feedShow(p: PodcastRow, urls: ReturnType<typeof podcastUrls>, updatedAt: Date): FeedShow {
  return {
    title: p.title, author: p.author ?? '', description: p.description ?? '', language: p.language, explicit: Boolean(p.explicit),
    category: p.category ?? '', subcategory: p.subcategory || undefined, ownerName: p.ownerName, ownerEmail: p.ownerEmail || undefined,
    type: p.type, website: p.website || undefined, guid: p.guid, locked: p.locked !== false,
    coverUrl: p.coverKey ? `${urls.cover(p.coverType)}?v=${new Date(p.updatedAt).getTime()}` : undefined, feedUrl: urls.feed, updatedAt,
  };
}

/** GET /api/pod/:slug/feed.xml: RSS 2.0 with itunes and podcast namespaces, ETag and Last-Modified. */
export const getFeed = async (req: Request, res: Response): Promise<void> => {
  try {
    const p = await podcastOf(req.params.slug);
    if (!p) { notFound(res); return; }
    openHeaders(res);
    const now = new Date();
    const episodes = await PodcastEpisode.find({ podcastId: p._id, ...liveFilter(now) }).sort({ publishAt: -1 }).limit(3000).lean<EpisodeRow[]>();
    const lastModified = new Date(Math.max(new Date(p.updatedAt).getTime(), ...episodes.map((e) => Math.max(new Date(e.updatedAt).getTime(), pubDateOf(e).getTime()))));
    const urls = podcastUrls(publicBase(req), p.slug);
    const xml = buildFeed(feedShow(p, urls, lastModified), episodes.map((e) => feedEpisode(e, urls)));
    const etag = `"${createHash('sha1').update(xml).digest('hex').slice(0, 27)}"`;
    res.setHeader('Cache-Control', `public, max-age=${FEED_MAX_AGE}`);
    if (notModified(req, res, etag, lastModified)) { res.status(304).end(); return; }
    res.type('application/rss+xml; charset=utf-8').send(xml);
  } catch (error) {
    logger.error('podcast feed failed', error as Error);
    res.status(500).type('text/plain').send('The feed could not be made. Try again.');
  }
};

/** The requested byte range, none, or 'bad' (416). */
export function byteRange(header: string | undefined, size: number): { start: number; end: number } | null | 'bad' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return 'bad';
  const start = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1]);
  const end = m[1] === '' || m[2] === '' ? size - 1 : Math.min(size - 1, Number(m[2]));
  return start <= end && start < size ? { start, end } : 'bad';
}

/** Streams a stored file with Content-Length, ranges, ETag and HEAD; `onFull` runs for a GET that is served. */
async function sendStored(req: Request, res: Response, key: string, type: string, lastModified: Date, maxAge: number, onServe?: () => void): Promise<void> {
  const info = await streamService.getR2FileInfo(key);
  if (!info.exists || !info.size) { notFound(res); return; }
  openHeaders(res);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', `public, max-age=${maxAge}`);
  res.setHeader('Content-Type', type);
  if (notModified(req, res, `"${createHash('sha1').update(`${key}:${info.size}`).digest('hex').slice(0, 20)}"`, lastModified)) { res.status(304).end(); return; }
  const range = byteRange(req.headers.range, info.size);
  if (range === 'bad') { res.status(416).setHeader('Content-Range', `bytes */${info.size}`).end(); return; }
  if (range) res.status(206).setHeader('Content-Range', `bytes ${range.start}-${range.end}/${info.size}`);
  res.setHeader('Content-Length', range ? range.end - range.start + 1 : info.size);
  if (req.method === 'HEAD') { res.end(); return; }
  onServe?.();
  sendStream(await streamService.createR2ReadStream(key, range?.start, range?.end), res);
}

/** GET|HEAD /api/pod/:slug/e/:file (<guid>.mp3|m4a): the episode's audio, counted as a download when it starts a listen. */
export const getEnclosure = async (req: Request, res: Response): Promise<void> => {
  try {
    const p = await podcastOf(req.params.slug);
    const [guid] = String(req.params.file ?? '').split('.');
    const e = p ? await liveEpisode(p, guid) : null;
    if (!p || !e?.media.key) { notFound(res); return; }
    const count = () => {
      const r = { episodeId: String(e._id), ip: req.ip ?? '', ua: req.get('user-agent'), range: req.get('range'), now: new Date(), salt: env.PODCAST_STATS_SALT || env.JWT_SECRET };
      void countDownload(mongoDownloadStore(p._id), r).catch((error: Error) => logger.warn('podcast download count failed', { error: error.message }));
    };
    await sendStored(req, res, e.media.key, String(e.media.type), new Date(e.updatedAt), FILE_MAX_AGE, count);
  } catch (error) {
    logger.error('podcast enclosure failed', error as Error);
    if (!res.headersSent) res.status(500).type('text/plain').send('The file could not be read.');
  }
};

/** GET /api/pod/:slug/cover.:ext: the cover art. */
export const getCover = async (req: Request, res: Response): Promise<void> => {
  try {
    const p = await podcastOf(req.params.slug);
    if (!p?.coverKey) { notFound(res); return; }
    await sendStored(req, res, p.coverKey, String(p.coverType), new Date(p.updatedAt), FILE_MAX_AGE);
  } catch (error) {
    logger.error('podcast cover failed', error as Error);
    if (!res.headersSent) res.status(500).type('text/plain').send('The cover could not be read.');
  }
};

/** GET /api/pod/:slug/e/:guid/chapters.json: Podcasting 2.0 chapters (application/json+chapters). */
export const getChapters = async (req: Request, res: Response): Promise<void> => {
  try {
    const p = await podcastOf(req.params.slug);
    const e = p ? await liveEpisode(p, req.params.guid) : null;
    if (!e?.chapters?.length) { notFound(res); return; }
    openHeaders(res);
    res.setHeader('Cache-Control', `public, max-age=${FEED_MAX_AGE}`);
    res.type(`${PODCAST_CHAPTERS_TYPE}; charset=utf-8`).send(JSON.stringify(podcastChapters(e.chapters, { durationSec: e.media.durationSec, title: e.title })));
  } catch (error) {
    logger.error('podcast chapters failed', error as Error);
    res.status(500).type('text/plain').send('The chapters could not be read.');
  }
};

/** GET /api/pod/:slug/e/:guid/transcript.:ext (vtt or srt): the episode's transcript. */
export const getTranscript = async (req: Request, res: Response): Promise<void> => {
  try {
    const p = await podcastOf(req.params.slug);
    const e = p ? await liveEpisode(p, req.params.guid) : null;
    const ext = req.params.ext;
    const key = ext === 'vtt' ? e?.transcript?.vttKey : ext === 'srt' ? e?.transcript?.srtKey : undefined;
    if (!e || !key) { notFound(res); return; }
    await sendStored(req, res, key, ext === 'vtt' ? 'text/vtt; charset=utf-8' : 'application/x-subrip; charset=utf-8', new Date(e.updatedAt), FEED_MAX_AGE);
  } catch (error) {
    logger.error('podcast transcript failed', error as Error);
    if (!res.headersSent) res.status(500).type('text/plain').send('The transcript could not be read.');
  }
};
