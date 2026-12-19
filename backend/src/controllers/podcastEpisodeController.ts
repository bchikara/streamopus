import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { v4 as uuidv4 } from 'uuid';
import { Podcast, PodcastEpisode } from '../models/Podcast';
import { enqueuePrepare, enqueuePublish } from '../queues/podcastQueue';
import { episodeFields, type EpisodeFields } from '../services/podcast/fields';
import { choiceOf, planPublish } from '../services/podcast/schedule';
import { ownedEpisode, ownedPodcast, publicBase, type EpisodeRow } from '../services/podcast/access';
import { episodeView } from '../services/podcast/podcastStore';
import { trashEpisode } from '../services/trash/moves';
import { usableExport } from '../services/podcast/episodeMedia';
import { ownedRecording } from '../services/editSource';
import { logger } from '../utils/logger';
import { episodeBookends } from '../services/podcast/episodeBookends';
import { BookendError } from '../services/bookends/showBookends';

/**
 * A podcast's episodes over REST (/api/podcasts/:id/episodes): make one from
 * an audio export or a take, change its words and when it goes out, retry
 * its files, delete it. Making one stores its sound in the background
 * (queues/podcastQueue.ts); a scheduled one also gets a delayed publish job.
 */

const MAX_EPISODES = 2000;
const userIdOf = (req: Request) => String(req.user?.userId);
const notFound = (res: Response) => { res.status(404).json({ success: false, message: 'Not found' }); };
const bad = (res: Response, message: string) => { res.status(400).json({ success: false, message }); };
const fail = (res: Response, what: string, error: unknown) => {
  logger.error(`podcast episode ${what} failed`, error as Error);
  res.status(500).json({ success: false, message: `Could not ${what}. Try again.` });
};

/** Set and unset parts of an update from the checked fields (null clears season, episode and explicit). */
function writeOf(f: EpisodeFields): { $set: Record<string, unknown>; $unset: Record<string, ''> } {
  const $set: Record<string, unknown> = {};
  const $unset: Record<string, ''> = {};
  for (const [k, v] of Object.entries(f)) {
    if (v === null) $unset[k] = '';
    else $set[k] = v;
  }
  return { $set, $unset };
}

/** Is the source the caller's, and usable? Null when it is, else the reason. */
async function sourceProblem(source: unknown, userId: string): Promise<{ kind: 'export' | 'take'; id: string } | string> {
  const s = (source && typeof source === 'object' ? source : {}) as Record<string, unknown>;
  if (typeof s.id !== 'string' || !mongoose.Types.ObjectId.isValid(s.id)) return 'Pick an export or a take.';
  if (s.kind === 'export') {
    const row = await usableExport(s.id, userId);
    return typeof row === 'string' ? row : { kind: 'export', id: s.id };
  }
  if (s.kind === 'take') return (await ownedRecording(s.id, userId)) ? { kind: 'take', id: s.id } : 'That take is not in your library.';
  return 'Pick an export or a take.';
}

/** Applies a publish choice from the body (when there is one): the status and time to write, and the job to queue. */
function publishWrite(body: Record<string, unknown>, now: Date): { set: Record<string, unknown>; unset: Record<string, ''>; delayMs?: number } | string | null {
  if (body.publish === undefined) return null;
  const choice = choiceOf(body.publish, body.publishAt);
  if (!choice) return 'Choose publish now, schedule, or draft.';
  const plan = planPublish(choice, now);
  if ('error' in plan) return plan.error;
  const set: Record<string, unknown> = { status: plan.status };
  const unset: Record<string, ''> = {};
  if (plan.publishAt) set.publishAt = plan.publishAt; else unset.publishAt = '';
  if (plan.status === 'published') set.publishedAt = plan.publishAt; else unset.publishedAt = '';
  return { set, unset, ...(plan.delayMs !== undefined ? { delayMs: plan.delayMs } : {}) };
}

async function afterWrite(row: EpisodeRow, delayMs: number | undefined): Promise<void> {
  if (delayMs !== undefined && row.publishAt) await enqueuePublish(String(row._id), row.publishAt, delayMs);
  await Podcast.updateOne({ _id: row.podcastId }, { $set: { updatedAt: new Date() } });
}

/** POST /api/podcasts/:id/episodes {source: {kind, id}, bookends?: 'show'|'none'|{mode:'custom',intro,outro}, title, notes, season, episode, explicit, publish, publishAt}. */
export const createEpisode = async (req: Request, res: Response): Promise<void> => {
  try {
    const p = await ownedPodcast(req.params.id, userIdOf(req));
    if (!p) { notFound(res); return; }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const fields = episodeFields(body, true);
    if (typeof fields === 'string') { bad(res, fields); return; }
    const pub = publishWrite({ publish: 'draft', ...body }, new Date());
    if (typeof pub === 'string' || !pub) { bad(res, pub || 'Choose publish now, schedule, or draft.'); return; }
    const source = await sourceProblem(body.source, userIdOf(req));
    if (typeof source === 'string') { bad(res, source); return; }
    const bookends = await episodeBookends(body.bookends, source, userIdOf(req));
    if (typeof bookends === 'string') { bad(res, bookends); return; }
    if ((await PodcastEpisode.countDocuments({ podcastId: p._id })) >= MAX_EPISODES) { res.status(409).json({ success: false, message: 'This podcast has the most episodes it can hold.' }); return; }
    const { $set } = writeOf(fields);
    const made = await PodcastEpisode.create({
      ...$set, ...pub.set, podcastId: p._id, userId: p.userId, guid: uuidv4(),
      source: { kind: source.kind, id: new mongoose.Types.ObjectId(source.id) }, media: { state: 'preparing' }, ...(bookends ? { bookends } : {}),
    });
    const row = made.toObject() as EpisodeRow;
    await enqueuePrepare(String(row._id));
    await afterWrite(row, pub.delayMs);
    res.status(201).json({ success: true, episode: episodeView(row, publicBase(req), p.slug) });
  } catch (error) {
    if (error instanceof BookendError) { res.status(error.status).json({ success: false, message: error.message }); return; }
    fail(res, 'create the episode', error);
  }
};

/** PATCH /api/podcasts/:id/episodes/:episodeId: words, numbers, and (with `publish`) when it goes out. */
export const updateEpisode = async (req: Request, res: Response): Promise<void> => {
  try {
    const ep = await ownedEpisode(req.params.id, req.params.episodeId, userIdOf(req));
    if (!ep) { notFound(res); return; }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const fields = episodeFields(body, false);
    if (typeof fields === 'string') { bad(res, fields); return; }
    const pub = publishWrite(body, new Date());
    if (typeof pub === 'string') { bad(res, pub); return; }
    const w = writeOf(fields);
    const $set = { ...w.$set, ...(pub?.set ?? {}) };
    const $unset = { ...w.$unset, ...(pub?.unset ?? {}) };
    const row = await PodcastEpisode.findOneAndUpdate({ _id: ep._id }, { ...(Object.keys($set).length ? { $set } : {}), ...(Object.keys($unset).length ? { $unset } : {}) }, { new: true }).lean<EpisodeRow>();
    if (!row) { notFound(res); return; }
    await afterWrite(row, pub?.delayMs);
    const p = await ownedPodcast(req.params.id, userIdOf(req));
    res.json({ success: true, episode: episodeView(row, publicBase(req), p?.slug ?? '') });
  } catch (error) { fail(res, 'save the episode', error); }
};

/** POST /api/podcasts/:id/episodes/:episodeId/retry: make the files again after a failure. */
export const retryEpisode = async (req: Request, res: Response): Promise<void> => {
  try {
    const ep = await ownedEpisode(req.params.id, req.params.episodeId, userIdOf(req));
    if (!ep) { notFound(res); return; }
    if (ep.media?.state !== 'error') { res.status(409).json({ success: false, message: 'This episode’s sound is not failed.' }); return; }
    await PodcastEpisode.updateOne({ _id: ep._id }, { $set: { 'media.state': 'preparing' }, $unset: { 'media.error': '' } });
    await enqueuePrepare(String(ep._id));
    res.json({ success: true });
  } catch (error) { fail(res, 'retry the episode', error); }
};

/** DELETE /api/podcasts/:id/episodes/:episodeId: the episode leaves the feed at once and goes to the Trash; its files and counts are removed 30 days later (services/trash/). */
export const removeEpisode = async (req: Request, res: Response): Promise<void> => {
  try {
    const ep = await ownedEpisode(req.params.id, req.params.episodeId, userIdOf(req));
    if (!ep) { notFound(res); return; }
    await trashEpisode(ep._id, userIdOf(req));
    res.json({ success: true, trashed: true });
  } catch (error) { fail(res, 'delete the episode', error); }
};
