import { Request, Response } from 'express';
import { Podcast } from '../models/Podcast';
import { ownedPodcast, podcastUrls, publicBase, type PodcastRow } from '../services/podcast/access';
import { distributionOf } from '../services/podcast/distributionStore';
import { applyDirectoryUpdate, directoryById, directoryUpdate } from '../services/podcast/directories';
import { emailSettingsFor } from '../services/podcast/emailExposure';
import { fundingList, txtList } from '../services/podcast/distributionFields';
import { addByFeedUrl, podcastIndexKeys, type FetchLike } from '../services/podcast/podcastIndex';
import { logger } from '../utils/logger';
import { comingSoon } from '../utils/comingSoon';

/**
 * The Distribution tab of a podcast (/api/podcasts/:id/distribution, owner
 * only): the feed checklist and directory list, the owner email's place in
 * the feed, Podcasting 2.0 funding and verification tags, where each
 * directory stands, and the one-click Podcast Index add (the only directory
 * with an open API for it; every other one is a link to its submit page).
 */

const userIdOf = (req: Request) => String(req.user?.userId);
const notFound = (res: Response) => { res.status(404).json({ success: false, message: 'Not found' }); };
const bad = (res: Response, message: string) => { res.status(400).json({ success: false, message }); };
const fail = (res: Response, what: string, error: unknown) => {
  logger.error(`podcast distribution: ${what} failed`, error as Error);
  res.status(500).json({ success: false, message: `Could not ${what}. Try again.` });
};

/** Sets fields on the owner's podcast and answers with the fresh distribution view. */
async function saveAndAnswer(req: Request, res: Response, p: PodcastRow, set: Record<string, unknown>): Promise<void> {
  const row = await Podcast.findOneAndUpdate({ _id: p._id }, { $set: set }, { new: true }).lean<PodcastRow>();
  if (!row) { notFound(res); return; }
  res.json({ success: true, distribution: await distributionOf(row, publicBase(req)) });
}

/** GET /api/podcasts/:id/distribution */
export const getDistribution = async (req: Request, res: Response): Promise<void> => {
  try {
    const p = await ownedPodcast(req.params.id, userIdOf(req));
    if (!p) { notFound(res); return; }
    res.json({ success: true, distribution: await distributionOf(p, publicBase(req)) });
  } catch (error) { fail(res, 'check the feed', error); }
};

/** PUT /api/podcasts/:id/distribution/email {mode: always|temporary|hidden, days?} */
export const setFeedEmail = async (req: Request, res: Response): Promise<void> => {
  try {
    const p = await ownedPodcast(req.params.id, userIdOf(req));
    if (!p) { notFound(res); return; }
    const b = (req.body ?? {}) as Record<string, unknown>;
    const settings = emailSettingsFor(b.mode, b.days, new Date());
    if (typeof settings === 'string') { bad(res, settings); return; }
    await saveAndAnswer(req, res, p, settings);
  } catch (error) { fail(res, 'save the email setting', error); }
};

/** PUT /api/podcasts/:id/distribution/extras {funding?, txt?} */
export const setExtras = async (req: Request, res: Response): Promise<void> => {
  try {
    const p = await ownedPodcast(req.params.id, userIdOf(req));
    if (!p) { notFound(res); return; }
    const b = (req.body ?? {}) as Record<string, unknown>;
    const set: Record<string, unknown> = {};
    if (b.funding !== undefined) {
      const funding = fundingList(b.funding);
      if (typeof funding === 'string') { bad(res, funding); return; }
      set.funding = funding;
    }
    if (b.txt !== undefined) {
      const txt = txtList(b.txt);
      if (typeof txt === 'string') { bad(res, txt); return; }
      set.txt = txt;
    }
    if (!Object.keys(set).length) { bad(res, 'Nothing to save.'); return; }
    await saveAndAnswer(req, res, p, set);
  } catch (error) { fail(res, 'save the feed tags', error); }
};

/** PUT /api/podcasts/:id/distribution/directories/:dir {status, url?} */
export const setDirectory = async (req: Request, res: Response): Promise<void> => {
  try {
    const p = await ownedPodcast(req.params.id, userIdOf(req));
    if (!p) { notFound(res); return; }
    const dir = directoryById(String(req.params.dir));
    if (!dir) { notFound(res); return; }
    const u = directoryUpdate(dir, req.body);
    if (typeof u === 'string') { bad(res, u); return; }
    await saveAndAnswer(req, res, p, { directories: applyDirectoryUpdate(p.directories ?? [], dir.id, u, new Date()) });
  } catch (error) { fail(res, 'save the status', error); }
};

/** POST /api/podcasts/:id/distribution/podcastindex: adds the feed through the Podcast Index API (503 not-set-up without a key). */
export const addToPodcastIndex = async (req: Request, res: Response): Promise<void> => {
  try {
    const p = await ownedPodcast(req.params.id, userIdOf(req));
    if (!p) { notFound(res); return; }
    const keys = podcastIndexKeys();
    const dir = directoryById('podcastindex');
    if (!keys || !dir) {
      res.status(503).json({ success: false, code: 'not-set-up', message: `${comingSoon('Adding to Podcast Index from here')} Use its add page instead.`, submitUrl: dir?.submitUrl });
      return;
    }
    const answer = await addByFeedUrl(podcastUrls(publicBase(req), p.slug).feed, keys, fetch as unknown as FetchLike);
    if (!answer.ok) { res.status(502).json({ success: false, message: answer.message }); return; }
    const update = answer.url ? { status: 'live' as const, url: answer.url } : { status: 'submitted' as const };
    await saveAndAnswer(req, res, p, { directories: applyDirectoryUpdate(p.directories ?? [], dir.id, update, new Date()) });
  } catch (error) { fail(res, 'add the feed to Podcast Index', error); }
};
