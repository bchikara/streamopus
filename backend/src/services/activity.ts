import mongoose from 'mongoose';
import { Activity, type ActivityTargetKind, type IActivity } from '../models/Activity';
import { Project } from '../models/Project';
import { personalOfFilter, Workspace } from '../models/Workspace';
import User from '../models/User';
import { logger } from '../utils/logger';
import {
  activityFilter, DEBOUNCED, foldsInto, ONCE, SESSION_GAP_MS, typeOf, visibleEntry,
  type ActivityAction, type ActivityQuery, type ActivityType, type ActivityVia, type Viewer,
} from '../utils/activityRules';
import { docHome, type OwnedDoc } from '../utils/workspaceRoles';
import { personalWorkspace } from './workspaceAccess';
import { currentOrigin } from '../middleware/requestOrigin';

/**
 * The workspace activity log. Controllers call recordActivity() after a
 * change went through; it never throws and never slows the answer down
 * (callers do not await it), so a log line can never fail the work itself.
 * Where the line belongs comes from the same rule as access
 * (utils/workspaceRoles.ts docHome): the show's workspace, or for a document
 * from before workspaces its maker's personal one.
 */

type Id = mongoose.Types.ObjectId;
const oid = (v: string): Id => new mongoose.Types.ObjectId(v);
const validId = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);

export type ActivityWhere = { workspaceId: unknown } | { projectId: unknown } | { doc: OwnedDoc };

export interface ActivityInput {
  /** The person who did it (an account id), or null with `actorName` for a reviewer without an account. */
  actorId: string | null;
  actorName?: string;
  action: ActivityAction;
  target: { kind: ActivityTargetKind; id: unknown; name?: string };
  where: ActivityWhere;
  detail?: string;
  /** How it was done; unset = read from the request in progress (an agent or API key sign-in), else a person. Autopilot callers pass 'autopilot'. */
  via?: ActivityVia;
  agentRunId?: string;
}

/** The workspace a document lives in (its own, or its maker's personal one, made if missing). */
export async function workspaceIdOfDoc(doc: OwnedDoc | null | undefined): Promise<Id | null> {
  const home = docHome(doc);
  if (home.kind === 'workspace') return validId(home.id) ? oid(home.id) : null;
  if (home.kind !== 'personal' || !validId(home.ownerId)) return null;
  const ws = await Workspace.findOne(personalOfFilter(oid(home.ownerId))).select('_id').lean<{ _id: Id }>();
  return ws?._id ?? (await personalWorkspace(home.ownerId))._id;
}

async function placeOf(where: ActivityWhere): Promise<{ workspaceId: Id; projectId?: Id } | null> {
  if ('workspaceId' in where) return validId(String(where.workspaceId)) ? { workspaceId: oid(String(where.workspaceId)) } : null;
  if ('doc' in where) {
    const workspaceId = await workspaceIdOfDoc(where.doc);
    return workspaceId ? { workspaceId } : null;
  }
  const pid = String(where.projectId ?? '');
  if (!validId(pid)) return null;
  const show = await Project.findById(pid).select('userId workspaceId').lean<{ _id: Id; userId?: Id; workspaceId?: Id }>();
  const workspaceId = show ? await workspaceIdOfDoc(show) : null;
  return workspaceId && show ? { workspaceId, projectId: show._id } : null;
}

const clip = (v: string | undefined, max: number): string | undefined => (v ? v.replace(/\s+/g, ' ').trim().slice(0, max) : undefined);

/** Extends the same person's last save of the same thing when it is within a working session. True when it did. */
async function fold(base: Record<string, unknown>, input: ActivityInput, targetId: string, now: Date): Promise<boolean> {
  const prev = await Activity.findOne({ workspaceId: base.workspaceId, actorId: base.actorId, action: input.action, 'target.id': targetId, via: { $nin: ['agent', 'api_key', 'autopilot'] }, lastAt: { $gte: new Date(now.getTime() - SESSION_GAP_MS) } })
    .sort({ lastAt: -1 }).select('actorId action target lastAt').lean<Pick<IActivity, 'actorId' | 'action' | 'target' | 'lastAt'> & { _id: Id }>();
  const yes = foldsInto(prev && { actorId: prev.actorId ? String(prev.actorId) : null, action: prev.action, targetId: prev.target.id, lastAt: prev.lastAt }, { actorId: input.actorId, action: input.action, targetId, at: now });
  if (!yes || !prev) return false;
  await Activity.updateOne({ _id: prev._id }, { $set: { lastAt: now, 'target.name': base.targetName }, $inc: { count: 1 } });
  return true;
}

/** Who acted how: the line's own `via`, else the request's (an agent run or an API key), else a person. */
function actorField(input: ActivityInput): { via: ActivityVia; agentRunId?: string } {
  const o = currentOrigin();
  const via = input.via ?? o?.via ?? 'person';
  const run = input.agentRunId ?? (via === 'agent' ? o?.agentRunId : undefined);
  return { via, ...(run ? { agentRunId: run.slice(0, 24) } : {}) };
}

/** Where the request came from (country and device, never an address), when the line is written while answering one. */
function originField(): { from?: { country: string | null; device: string } } {
  const o = currentOrigin();
  return o ? { from: { country: o.country, device: o.device.slice(0, 80) } } : {};
}

async function write(input: ActivityInput): Promise<void> {
  const place = await placeOf(input.where);
  if (!place) return;
  const now = new Date();
  const targetId = String(input.target.id ?? '').slice(0, 64);
  const actorId = input.actorId && validId(input.actorId) ? oid(input.actorId) : null;
  const targetName = clip(input.target.name, 200) ?? '';
  const base = { workspaceId: place.workspaceId, actorId, targetName };
  const actor = actorField(input);
  // Only a person's saves fold: an agent's or a key's line stays its own, so the log says who acted how.
  if (DEBOUNCED.has(input.action) && actorId && actor.via === 'person' && (await fold(base, input, targetId, now))) return;
  const row = {
    workspaceId: place.workspaceId, ...(place.projectId ? { projectId: place.projectId } : {}), actorId,
    ...(input.actorName ? { actorName: clip(input.actorName, 80) } : {}), action: input.action,
    target: { kind: input.target.kind, id: targetId, name: targetName }, ...(input.detail ? { detail: clip(input.detail, 200) } : {}),
    count: 1, at: now, lastAt: now, ...originField(), ...actor,
  };
  if (ONCE.has(input.action)) {
    await Activity.updateOne({ workspaceId: place.workspaceId, action: input.action, 'target.id': targetId }, { $setOnInsert: row }, { upsert: true });
    return;
  }
  await Activity.create(row);
}

/** Writes one line of the log. Never throws; callers do not wait for it. */
export async function recordActivity(input: ActivityInput): Promise<void> {
  try {
    await write(input);
  } catch (error) {
    logger.warn('Activity not recorded', { action: input.action, error: (error as Error).message });
  }
}

// ---- Reading ----------------------------------------------------------------

export interface ActivityView {
  id: string; action: ActivityAction; type: ActivityType; actor: { id: string | null; name: string };
  target: { kind: ActivityTargetKind; id: string; name: string }; detail?: string; count: number; at: string; lastAt: string; projectId?: string;
  /** Audit log only (owners and admins): where it came from. */
  from?: { country: string | null; device: string };
  /** How the actor acted, when not by their own click: an agent run (with its id), autopilot, an API key. */
  via?: ActivityVia;
  agentRunId?: string;
}

export type Row = Pick<IActivity, 'action' | 'actorId' | 'actorName' | 'target' | 'detail' | 'count' | 'at' | 'lastAt' | 'projectId' | 'from' | 'via' | 'agentRunId'> & { _id: Id };

export async function namesOf(rows: Row[]): Promise<Map<string, string>> {
  const ids = [...new Set(rows.filter((r) => r.actorId).map((r) => String(r.actorId)))];
  const users = ids.length ? await User.find({ _id: { $in: ids.map(oid) } }).select('name').lean<Array<{ _id: Id; name?: string }>>() : [];
  return new Map(users.map((u) => [String(u._id), u.name || 'Someone']));
}

export function viewActivity(r: Row, names: Map<string, string>, viewer: Viewer): ActivityView {
  const actorId = r.actorId ? String(r.actorId) : null;
  const shown = visibleEntry({ action: r.action, name: r.target.name, detail: r.detail, actorId }, viewer);
  const hidden = shown.name !== r.target.name;
  return {
    id: String(r._id), action: r.action, type: typeOf(r.action),
    actor: { id: actorId, name: (actorId && names.get(actorId)) || r.actorName || 'Someone' },
    target: { kind: r.target.kind, id: hidden ? '' : r.target.id, name: shown.name },
    ...(shown.detail ? { detail: shown.detail } : {}), count: r.count ?? 1,
    at: new Date(r.at).toISOString(), lastAt: new Date(r.lastAt ?? r.at).toISOString(), ...(r.projectId ? { projectId: String(r.projectId) } : {}),
    ...(r.via && r.via !== 'person' ? { via: r.via } : {}), ...(r.agentRunId ? { agentRunId: r.agentRunId } : {}),
  };
}

export interface ActivityPage { entries: ActivityView[]; next: string | null }

/** A page of the log for one workspace or one show, newest first. The scope must come from an access check; `viewer` decides what each line shows (utils/activityRules.ts visibleEntry). */
export async function listActivity(scope: { workspaceId: Id } | { projectId: Id }, q: ActivityQuery, viewer: Viewer): Promise<ActivityPage> {
  const rows = await Activity.find(activityFilter(scope, q, oid)).sort({ _id: -1 }).limit(q.limit + 1).lean<Row[]>();
  const page = rows.slice(0, q.limit);
  const names = await namesOf(page);
  return { entries: page.map((r) => viewActivity(r, names, viewer)), next: rows.length > q.limit ? String(page[page.length - 1]._id) : null };
}

/** The people who appear in a workspace's log, for the person filter. */
export async function actorsOf(workspaceId: Id): Promise<Array<{ id: string; name: string }>> {
  const ids = (await Activity.distinct('actorId', { workspaceId, actorId: { $ne: null } })) as Id[];
  const users = ids.length ? await User.find({ _id: { $in: ids.slice(0, 200) } }).select('name').lean<Array<{ _id: Id; name?: string }>>() : [];
  return users.map((u) => ({ id: String(u._id), name: u.name || 'Someone' })).sort((a, b) => a.name.localeCompare(b.name));
}

// ---- Retention --------------------------------------------------------------

/** An account deleted: its lines stay with the team, without the account id, as "Deleted account". */
export async function forgetActivityOf(uid: Id): Promise<void> {
  await Activity.updateMany({ actorId: uid }, { $set: { actorId: null, actorName: 'Deleted account' } });
}

/** A workspace deleted: its log goes with it. */
export async function purgeActivityOf(workspaceIds: Id[]): Promise<void> {
  if (workspaceIds.length) await Activity.deleteMany({ workspaceId: { $in: workspaceIds } });
}

/** The lines this person wrote, for "Download my data". */
export async function activityForExport(uid: Id): Promise<unknown[]> {
  return Activity.find({ actorId: uid }).sort({ _id: -1 }).limit(10000).lean();
}
