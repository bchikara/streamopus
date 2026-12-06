import { Request, Response } from 'express';
import { randomBytes } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { v4 as uuidv4, v5 as uuidv5 } from 'uuid';
import { Podcast, PodcastEpisode } from '../models/Podcast';
import { putFileStreamed, deleteObject } from '../services/r2Service';
import { APPLE_CATEGORIES, PODCAST_LANGUAGES } from '../services/podcast/categories';
import { checkCover, coverColor } from '../services/podcast/cover';
import { podcastFields } from '../services/podcast/fields';
import { coverKey, ownedPodcast, podcastUrls, publicBase, type EpisodeRow, type PodcastRow } from '../services/podcast/access';
import { deletePodcast, downloadSeries, episodeView, liveCount, podcastView, sourceOptions } from '../services/podcast/podcastStore';
import { isLive } from '../services/podcast/schedule';
import { logger } from '../utils/logger';
import { NOT_TRASHED } from '../utils/trashRules';

/**
 * The owner's podcasts over REST (/api/podcasts): list, create, read with
 * episodes and download stats, change, cover art, delete, and the sources an
 * episode can be made from. Episodes: podcastEpisodeController.ts. The public
 * feed and files: podcastFeedController.ts.
 */

/** Podcasting 2.0 podcast:guid namespace (uuidv5 of the feed address without its scheme). */
const PODCAST_GUID_NS = 'ead4c236-bf58-58c6-a2c6-a1b28d128cb6';
const MAX_PODCASTS = 20;

const userIdOf = (req: Request) => String(req.user?.userId);
const notFound = (res: Response) => { res.status(404).json({ success: false, message: 'Not found' }); };
const fail = (res: Response, what: string, error: unknown) => {
  logger.error(`podcast ${what} failed`, error as Error);
  res.status(500).json({ success: false, message: `Could not ${what}. Try again.` });
};

/** GET /api/podcasts/meta: Apple's categories and the languages offered. */
export const podcastMeta = (_req: Request, res: Response): void => {
  res.json({ success: true, categories: APPLE_CATEGORIES, languages: PODCAST_LANGUAGES });
};

/** GET /api/podcasts: the caller's podcasts with episode counts and total downloads. */
export const listPodcasts = async (req: Request, res: Response): Promise<void> => {
  try {
    const base = publicBase(req);
    const rows = await Podcast.find({ userId: userIdOf(req) }).sort({ createdAt: -1 }).lean<PodcastRow[]>();
    const counts = await PodcastEpisode.aggregate<{ _id: unknown; episodes: number; downloads: number }>([
      { $match: { podcastId: { $in: rows.map((r) => r._id) }, ...NOT_TRASHED } },
      { $group: { _id: '$podcastId', episodes: { $sum: 1 }, downloads: { $sum: '$downloads' } } },
    ]);
    const by = new Map(counts.map((c) => [String(c._id), c]));
    res.json({
      success: true,
      podcasts: rows.map((p) => ({
        id: String(p._id), title: p.title, author: p.author ?? '', feedUrl: podcastUrls(base, p.slug).feed,
        ...(p.coverKey ? { coverUrl: `${podcastUrls(base, p.slug).cover(p.coverType)}?v=${new Date(p.updatedAt).getTime()}` } : {}),
        episodes: by.get(String(p._id))?.episodes ?? 0, downloads: by.get(String(p._id))?.downloads ?? 0,
      })),
    });
  } catch (error) { fail(res, 'load your podcasts', error); }
};

/** POST /api/podcasts: a new podcast with a random public slug and a fixed podcast:guid. */
export const createPodcast = async (req: Request, res: Response): Promise<void> => {
  try {
    const fields = podcastFields(req.body, true);
    if (typeof fields === 'string') { res.status(400).json({ success: false, message: fields }); return; }
    if ((await Podcast.countDocuments({ userId: userIdOf(req) })) >= MAX_PODCASTS) { res.status(409).json({ success: false, message: `You can have up to ${MAX_PODCASTS} podcasts.` }); return; }
    const slug = randomBytes(9).toString('base64url');
    const feed = podcastUrls(publicBase(req), slug).feed.replace(/^https?:\/\//, '');
    const row = await Podcast.create({ ...fields, userId: userIdOf(req), slug, guid: uuidv5(feed, PODCAST_GUID_NS) });
    res.status(201).json({ success: true, podcast: podcastView(row.toObject() as PodcastRow, publicBase(req), 0) });
  } catch (error) { fail(res, 'create the podcast', error); }
};

/** GET /api/podcasts/:id: the podcast, its episodes (newest first) and 30 days of downloads. */
export const getPodcast = async (req: Request, res: Response): Promise<void> => {
  try {
    const p = await ownedPodcast(req.params.id, userIdOf(req));
    if (!p) { notFound(res); return; }
    const base = publicBase(req);
    const now = new Date();
    const episodes = await PodcastEpisode.find({ podcastId: p._id, ...NOT_TRASHED }).sort({ createdAt: -1 }).limit(500).lean<EpisodeRow[]>();
    const views = episodes.map((e) => episodeView(e, base, p.slug, now));
    const live = episodes.filter((e) => isLive({ status: e.status, publishAt: e.publishAt, mediaReady: e.media?.state === 'ready' }, now)).length;
    res.json({
      success: true, podcast: podcastView(p, base, live), episodes: views,
      stats: { total: views.reduce((s, e) => s + e.downloads, 0), days: await downloadSeries(p._id, now) },
    });
  } catch (error) { fail(res, 'load the podcast', error); }
};

/** PATCH /api/podcasts/:id: change any of the show's fields. */
export const updatePodcast = async (req: Request, res: Response): Promise<void> => {
  try {
    const p = await ownedPodcast(req.params.id, userIdOf(req));
    if (!p) { notFound(res); return; }
    const fields = podcastFields(req.body, false);
    if (typeof fields === 'string') { res.status(400).json({ success: false, message: fields }); return; }
    const row = await Podcast.findOneAndUpdate({ _id: p._id }, { $set: fields }, { new: true }).lean<PodcastRow>();
    if (!row) { notFound(res); return; }
    res.json({ success: true, podcast: podcastView(row, publicBase(req), await liveCount(row._id)) });
  } catch (error) { fail(res, 'save the podcast', error); }
};

/** PUT /api/podcasts/:id/cover (multipart `file`): a square JPG or PNG, 1400 to 3000 px, read from its bytes. */
export const uploadCover = async (req: Request, res: Response): Promise<void> => {
  let tmp = '';
  try {
    const p = await ownedPodcast(req.params.id, userIdOf(req));
    if (!p) { notFound(res); return; }
    if (!req.file?.buffer) { res.status(400).json({ success: false, message: 'Choose a picture.' }); return; }
    const check = checkCover(req.file.buffer);
    if (!check.ok) { res.status(400).json({ success: false, message: check.message }); return; }
    tmp = path.join(os.tmpdir(), `cue-cover-${uuidv4()}`);
    fs.writeFileSync(tmp, req.file.buffer);
    const key = coverKey(String(p._id), check.info.type);
    await putFileStreamed(key, tmp, check.info.type);
    const row = await Podcast.findOneAndUpdate({ _id: p._id }, { $set: { coverKey: key, coverType: check.info.type, coverSize: check.info.width, coverColor: coverColor(req.file.buffer) } }, { new: true }).lean<PodcastRow>();
    if (p.coverKey) await deleteObject(p.coverKey);
    res.json({ success: true, recommended: check.recommended, size: check.info.width, podcast: row ? podcastView(row, publicBase(req), await liveCount(row._id)) : undefined });
  } catch (error) {
    fail(res, 'save the cover', error);
  } finally {
    if (tmp) fs.rmSync(tmp, { force: true });
  }
};

/** DELETE /api/podcasts/:id: the podcast, its episodes, their files and counts. The feed stops answering. */
export const removePodcast = async (req: Request, res: Response): Promise<void> => {
  try {
    const p = await ownedPodcast(req.params.id, userIdOf(req));
    if (!p) { notFound(res); return; }
    await deletePodcast(p);
    res.json({ success: true });
  } catch (error) { fail(res, 'delete the podcast', error); }
};

/** GET /api/podcasts/:id/sources: audio exports and takes an episode can be made from. */
export const listSources = async (req: Request, res: Response): Promise<void> => {
  try {
    const p = await ownedPodcast(req.params.id, userIdOf(req));
    if (!p) { notFound(res); return; }
    res.json({ success: true, sources: await sourceOptions(userIdOf(req)) });
  } catch (error) { fail(res, 'load your exports', error); }
};
