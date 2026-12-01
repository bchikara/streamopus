import mongoose from 'mongoose';
import { PostingSchedule } from '../../models/PostingSchedule';
import { SocialPost } from '../../models/SocialPost';
import { currentWorkspace } from '../workspaceAccess';
import { can } from '../../utils/workspaceRoles';
import { checkSlots, LOOK_AHEAD_DAYS, nextFreeSlot, type Slot } from './slots';

/**
 * The workspace's queue posting times (read by any member, changed by
 * editors and up) and the time "Add to queue" picks: the first one from now
 * no waiting post of the workspace holds.
 */

type Id = mongoose.Types.ObjectId;

export class ScheduleError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export interface ScheduleView { timeZone: string | null; slots: Slot[]; canEdit: boolean; next: string | null }

const WAITING = ['scheduled', 'waiting'];

/** Times waiting posts of the workspace already hold. */
async function takenTimes(workspaceId: Id, now: number): Promise<number[]> {
  const rows = await SocialPost.find({ workspaceId, status: { $in: WAITING }, scheduledAt: { $gte: new Date(now - 60_000), $lte: new Date(now + (LOOK_AHEAD_DAYS + 1) * 86_400_000) } })
    .select('scheduledAt').lean<Array<{ scheduledAt?: Date | null }>>();
  return rows.flatMap((r) => (r.scheduledAt ? [r.scheduledAt.getTime()] : []));
}

/** The next free queue time for a workspace, or null (no times set, or every one taken). */
export async function nextQueueTime(workspaceId: Id, now = Date.now()): Promise<Date | null> {
  const s = await PostingSchedule.findOne({ workspaceId }).lean<{ timeZone: string; slots: Slot[] }>();
  if (!s || !s.slots.length) return null;
  const at = nextFreeSlot(s.slots, s.timeZone, now, await takenTimes(workspaceId, now));
  return at === null ? null : new Date(at);
}

export async function getSchedule(userId: string): Promise<ScheduleView> {
  const { ws, role } = await currentWorkspace(userId);
  const s = await PostingSchedule.findOne({ workspaceId: ws._id }).lean<{ timeZone: string; slots: Slot[] }>();
  const next = s ? await nextQueueTime(ws._id) : null;
  return { timeZone: s?.timeZone ?? null, slots: s?.slots ?? [], canEdit: can(role, 'edit'), next: next ? next.toISOString() : null };
}

/** PUT /api/social/schedule {timeZone, slots: [{day, minute}]}. */
export async function saveSchedule(userId: string, body: unknown): Promise<ScheduleView> {
  const { ws, role } = await currentWorkspace(userId);
  if (!can(role, 'edit')) throw new ScheduleError(403, 'Viewers cannot change posting times. Ask an admin for Editor access.');
  const b = (body && typeof body === 'object' ? body : {}) as { timeZone?: unknown; slots?: unknown };
  const c = checkSlots(b.slots, b.timeZone);
  if (!c.ok) throw new ScheduleError(400, c.error);
  await PostingSchedule.updateOne(
    { workspaceId: ws._id },
    { $set: { timeZone: c.timeZone, slots: c.slots, userId: new mongoose.Types.ObjectId(userId) } },
    { upsert: true },
  );
  return getSchedule(userId);
}

/** Account deletion: posting times they last changed go (the workspace sets them again). */
export async function deleteSchedulesOf(userId: Id): Promise<void> {
  await PostingSchedule.deleteMany({ userId });
}
