import mongoose from 'mongoose';
import Webinar from '../../models/Webinar';
import { Edit, Recording } from '../../models/Project';
import { Podcast, PodcastEpisode } from '../../models/Podcast';
import type { ReportTarget } from '../../models/TrustReport';
import { resumeEditLinks, resumeTakeLinks, suspendLinks } from '../trash/links';
import { IN_TRASH } from '../../utils/trashRules';

/**
 * Taking an item down and putting it back (models/takedown.ts). The hiding
 * reuses the Trash's: a take's or edit's review links are suspended exactly
 * as a move to the Trash suspends them (trash/links.ts suspendLinks), and
 * every public resolver that refuses an item in the Trash refuses a taken-down
 * one too (trashedAny, NOT_TAKEN_DOWN, the podcast liveFilter, the webinar
 * holds). The owner keeps the item and cannot undo the mark; restoring it
 * from their Trash does not lift it. Writes are conditional, so a double
 * click acts once.
 */

type Id = mongoose.Types.ObjectId;
export interface TakedownBy { by: string; reportId?: string; dmcaId?: string; reason: string }
export type TakedownResult = { ok: true; changed: boolean } | { ok: false; status: 400 | 404; message: string };

const asId = (v: unknown): Id | null => (v && mongoose.Types.ObjectId.isValid(String(v)) ? new mongoose.Types.ObjectId(String(v)) : null);

function markOf(b: TakedownBy, now: Date): Record<string, unknown> {
  return {
    takedown: {
      at: now, by: new mongoose.Types.ObjectId(b.by), reason: b.reason.slice(0, 40),
      ...(b.reportId ? { reportId: new mongoose.Types.ObjectId(b.reportId) } : {}),
      ...(b.dmcaId ? { dmcaId: new mongoose.Types.ObjectId(b.dmcaId) } : {}),
    },
  };
}

const UP = { 'takedown.at': { $not: { $type: 'date' } } };
const DOWN = { 'takedown.at': { $type: 'date' } };

type Model = typeof Webinar | typeof Recording | typeof Edit | typeof PodcastEpisode | typeof Podcast;

function modelOf(t: ReportTarget): { model: Model; id: Id } | null {
  const id = asId(t.id);
  if (!id) return null;
  switch (t.kind) {
    case 'webinar': return { model: Webinar, id };
    case 'review': return t.editId ? { model: Edit, id: asId(t.editId) as Id } : { model: Recording, id };
    case 'episode': return { model: PodcastEpisode, id };
    case 'podcast': return { model: Podcast, id };
    default: return null;
  }
}

const NOT_A_PAGE = 'This link is not a Cue page, so there is nothing to take down here. Warn or suspend the owner instead.';

export async function takeDown(t: ReportTarget, b: TakedownBy, now = new Date()): Promise<TakedownResult> {
  const m = modelOf(t);
  if (!m) return { ok: false, status: 400, message: NOT_A_PAGE };
  const exists = await (m.model as typeof Webinar).exists({ _id: m.id });
  if (!exists) return { ok: false, status: 404, message: 'That item no longer exists.' };
  const done = await (m.model as typeof Webinar).updateOne({ _id: m.id, ...UP }, { $set: markOf(b, now) });
  if (t.kind === 'review') await suspendLinks(t.editId ? { editId: m.id } : { recordingId: m.id }, now);
  if (t.kind === 'episode') {
    const e = await PodcastEpisode.findById(m.id).select('podcastId').lean<{ podcastId: Id }>();
    if (e) await Podcast.updateOne({ _id: e.podcastId }, { $set: { updatedAt: now } });
  }
  return { ok: true, changed: done.modifiedCount > 0 };
}

/** Lifts the mark. Review links come back only when the item is not also in the owner's Trash. */
export async function restore(t: ReportTarget): Promise<TakedownResult> {
  const m = modelOf(t);
  if (!m) return { ok: false, status: 400, message: NOT_A_PAGE };
  const done = await (m.model as typeof Webinar).updateOne({ _id: m.id, ...DOWN }, { $unset: { takedown: 1 } });
  if (done.modifiedCount && t.kind === 'review') {
    if (t.editId) {
      if (!(await Edit.exists({ _id: m.id, ...IN_TRASH }))) await resumeEditLinks(m.id);
    } else if (!(await Recording.exists({ _id: m.id, ...IN_TRASH }))) {
      await resumeTakeLinks(m.id);
    }
  }
  return { ok: true, changed: done.modifiedCount > 0 };
}

/** Whether the item is taken down now (for the queue). */
export async function isDown(t: ReportTarget): Promise<boolean> {
  const m = modelOf(t);
  return m ? Boolean(await (m.model as typeof Webinar).exists({ _id: m.id, ...DOWN })) : false;
}
