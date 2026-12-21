import mongoose from 'mongoose';
import { WITH_TRASHED } from '../../models/trash';
import { Edit, Export, Project, Recording } from '../../models/Project';
import Session from '../../models/Session';
import { Clip } from '../../models/Clip';
import { StreamRun } from '../../models/Usage';
import { SocialPost } from '../../models/SocialPost';
import { isPlannedSession, type Activation, type OnboardingFacts } from './onboardingRules';

/**
 * What the account has done, read from its own data, for the Getting started
 * checklist, plus the dates of the first milestones so activation can be
 * filled in for anything that happened before it was stored.
 */

interface SessionRow { date?: Date; startTime?: string; timezone?: string; createdAt?: Date; invitees?: unknown[]; status?: string; crew?: Array<{ role?: string; joinedAt?: Date }> }

const firstAt = async <T>(q: Promise<T | null>, pick: (row: T) => Date | undefined): Promise<Date | undefined> => {
  const row = await q;
  return row ? pick(row) : undefined;
};

/** Earliest guest who entered one of these sessions. */
function firstGuest(sessions: SessionRow[]): Date | undefined {
  let best: Date | undefined;
  for (const s of sessions) {
    for (const c of s.crew ?? []) {
      if (c.role !== 'guest' || !c.joinedAt) continue;
      if (!best || c.joinedAt < best) best = c.joinedAt;
    }
  }
  return best;
}

export async function loadFacts(userId: string): Promise<{ facts: OnboardingFacts; seen: Activation }> {
  const uid = new mongoose.Types.ObjectId(userId);
  // A step done stays done when its show or session is later deleted to the Trash.
  const projects = await Project.find({ userId: uid }).setOptions(WITH_TRASHED).select('_id').lean<Array<{ _id: mongoose.Types.ObjectId }>>();
  const projectIds = projects.map((p) => p._id);
  const [takeAt, exportAt, liveAt, edit, clip, sessions, anyClip, posted] = await Promise.all([
    projectIds.length
      ? firstAt(Recording.findOne({ projectId: { $in: projectIds } }).sort({ createdAt: 1 }).select('createdAt').lean<{ createdAt?: Date }>(), (r) => r.createdAt)
      : Promise.resolve(undefined),
    firstAt(Export.findOne({ userId: uid, status: { $in: ['ready', 'completed'] } }).sort({ createdAt: 1 }).select('readyAt createdAt').lean<{ readyAt?: Date; createdAt?: Date }>(), (r) => r.readyAt ?? r.createdAt),
    firstAt(StreamRun.findOne({ userId: uid }).sort({ startedAt: 1 }).select('startedAt').lean<{ startedAt?: Date }>(), (r) => r.startedAt),
    Edit.exists({ userId: uid }),
    Clip.exists({ userId: uid, status: { $ne: 'suggested' } }),
    Session.find({ userId: uid }).setOptions(WITH_TRASHED).sort({ createdAt: -1 }).limit(200).select('date startTime timezone createdAt invitees status crew.role crew.joinedAt').lean<SessionRow[]>(),
    Clip.exists({ userId: uid }),
    SocialPost.exists({ userId: uid, status: 'published' }),
  ]);
  const guestAt = firstGuest(sessions);
  const facts: OnboardingFacts = {
    take: Boolean(takeAt),
    guest: Boolean(guestAt) || sessions.some((s) => s.status !== 'cancelled' && (s.invitees?.length ?? 0) > 0),
    edit: Boolean(edit) || Boolean(exportAt),
    clip: Boolean(clip),
    live: Boolean(liveAt),
    scheduled: sessions.some(isPlannedSession),
    clips: Boolean(anyClip),
    posted: Boolean(posted),
  };
  return { facts, seen: { firstTakeAt: takeAt, firstGuestJoinedAt: guestAt, firstExportAt: exportAt, firstLiveAt: liveAt } };
}
