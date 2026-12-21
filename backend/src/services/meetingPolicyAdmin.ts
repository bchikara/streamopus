import mongoose from 'mongoose';
import { WITH_TRASHED } from '../models/trash';
import Meeting from '../models/Meeting';
import MeetingAsk from '../models/MeetingAsk';
import MeetingMemory from '../models/MeetingMemory';
import User from '../models/User';
import { AgentAction, AgentActionLog } from '../models/AgentAction';
import { MeetingPolicyAudit } from '../models/MeetingPolicyAudit';
import { Workspace } from '../models/Workspace';
import { logger } from '../utils/logger';
import {
  DEFAULT_POLICY, diffPolicy, policyOf, readPolicyPatch, retentionCutoff, retentionShortened, type MeetingPolicy, type PolicyChange,
} from '../utils/meetingPolicy';
import { can, type WorkspaceRole } from '../utils/workspaceRoles';
import { forgetPolicyCache, workspaceIdOfSession } from './meetingPolicy';
import { recordActivity } from './activity';
import { isPersonal, workspaceRole, type WorkspaceLean } from './workspaceAccess';
import { WorkspaceError } from './workspaceMembers';

/**
 * Owners and admins set a workspace's meeting policy; every member reads
 * what is in force (Settings > Meeting rules). Each change is audited
 * (models/MeetingPolicyAudit.ts) and noted in the workspace activity. A
 * shorter retention starts the purge at once; the 6-hourly retention sweep
 * (services/retention.ts) runs it for every workspace that keeps meetings
 * for a set time, and fills in the workspace of meetings from before
 * policies existed.
 */

type Id = mongoose.Types.ObjectId;
const asId = (v: unknown): Id | null => (typeof v === 'string' && mongoose.Types.ObjectId.isValid(v) ? new mongoose.Types.ObjectId(v) : null);

/** Everything Cue keeps about these meetings: transcript and notes, questions, memory from them, agent actions and their log. */
export async function deleteMeetingData(ids: Id[]): Promise<void> {
  if (!ids.length) return;
  await Promise.all([
    Meeting.deleteMany({ _id: { $in: ids } }), MeetingAsk.deleteMany({ meetingId: { $in: ids } }), MeetingMemory.deleteMany({ meetingId: { $in: ids } }),
    AgentAction.deleteMany({ meetingId: { $in: ids } }), AgentActionLog.deleteMany({ meetingId: { $in: ids } }),
  ]);
}

const PURGE_BATCH = 200;

/** Deletes this workspace's ended meetings that are past its retention. Returns how many went. */
export async function purgeExpiredMeetings(workspaceId: string, now = Date.now()): Promise<number> {
  const wid = asId(workspaceId);
  if (!wid) return 0;
  const ws = await Workspace.findById(wid).select('settings').lean<{ settings?: { meetings?: unknown } }>();
  const cut = ws ? retentionCutoff(policyOf(ws.settings?.meetings), now) : null;
  if (!cut) return 0;
  let total = 0;
  for (;;) {
    const ids = (await Meeting.find({ workspaceId: wid, status: 'ended', endedAt: { $lt: cut } }).setOptions(WITH_TRASHED).select('_id').limit(PURGE_BATCH).lean<Array<{ _id: Id }>>()).map((r) => r._id);
    if (!ids.length) break;
    await deleteMeetingData(ids);
    total += ids.length;
    if (ids.length < PURGE_BATCH) break;
  }
  if (total) logger.info('Meeting retention: meetings deleted', { workspaceId, deleted: total });
  return total;
}

/** Meetings from before policies carry no workspace: give them the one their session belongs to. Returns how many were filled. */
export async function stampMeetingWorkspaces(limit = 500): Promise<number> {
  const rows = await Meeting.find({ workspaceId: { $exists: false } }).select('sessionId').limit(limit).lean<Array<{ _id: Id; sessionId: Id }>>();
  let n = 0;
  for (const r of rows) {
    const wsId = await workspaceIdOfSession(r.sessionId);
    if (!wsId) continue;
    await Meeting.updateOne({ _id: r._id, workspaceId: { $exists: false } }, { $set: { workspaceId: new mongoose.Types.ObjectId(wsId) } });
    n++;
  }
  return n;
}

/** The sweep: fill missing workspaces, then purge every workspace that keeps meetings for a set time. */
export async function sweepMeetingRetention(now = Date.now()): Promise<number> {
  await stampMeetingWorkspaces();
  const ids = await Workspace.find({ 'settings.meetings.retentionDays': { $type: 'number' } }).distinct('_id') as Id[];
  let total = 0;
  for (const id of ids) total += await purgeExpiredMeetings(String(id), now);
  return total;
}

/** A retention made shorter: purge now, in the background, so the admin's save is not held up. */
export function purgeLater(workspaceId: string): void {
  void stampMeetingWorkspaces()
    .then(() => purgeExpiredMeetings(workspaceId))
    .catch((error: unknown) => logger.error('Meeting retention purge failed', { workspaceId, error: (error as Error).message }));
}

export interface AuditRow { id: string; at: string; by: string; changes: PolicyChange[] }

async function auditOf(workspaceId: Id): Promise<AuditRow[]> {
  const rows = await MeetingPolicyAudit.find({ workspaceId }).sort({ createdAt: -1 }).limit(30).lean<Array<{ _id: Id; actorId: Id; changes: PolicyChange[]; createdAt: Date }>>();
  const people = await User.find({ _id: { $in: rows.map((r) => r.actorId) } }).select('name').lean<Array<{ _id: Id; name?: string }>>();
  const nameOf = (id: Id) => people.find((p) => String(p._id) === String(id))?.name || 'A former member';
  return rows.map((r) => ({ id: String(r._id), at: r.createdAt.toISOString(), by: nameOf(r.actorId), changes: r.changes }));
}

type WsRow = Pick<WorkspaceLean, '_id' | 'ownerId' | 'members' | 'personalOf' | 'settings' | 'name'> & { updatedAt: Date };

async function contextOf(workspaceId: string, userId: string): Promise<{ ws: WsRow; role: WorkspaceRole }> {
  const wid = asId(workspaceId);
  const ws = wid ? await Workspace.findById(wid).select('name ownerId members personalOf settings updatedAt').lean<WsRow>() : null;
  const role = ws ? await workspaceRole(ws, userId) : null;
  if (!ws || !role) throw new WorkspaceError(404, 'Workspace not found');
  return { ws, role };
}

export interface PolicyPage { policy: MeetingPolicy; defaults: MeetingPolicy; canManage: boolean; personal: boolean; audit: AuditRow[] }

/** GET: what is in force, for any member; the change history for owners and admins. */
export async function policyPage(workspaceId: string, userId: string): Promise<PolicyPage> {
  const { ws, role } = await contextOf(workspaceId, userId);
  const canManage = can(role, 'members');
  return {
    policy: policyOf(ws.settings?.meetings), defaults: DEFAULT_POLICY, canManage, personal: isPersonal(ws),
    audit: canManage ? await auditOf(ws._id) : [],
  };
}

const LABEL: Record<string, string> = {
  transcribe: 'Transcription', guests: 'Outside guests', assistant: 'Assistant', memory: 'Meeting memory', aiWriting: 'AI writing',
  autopilot: 'Autopilot', shareByLink: 'Share by link', retentionDays: 'Keep meetings', 'tools.linear': 'Linear', 'tools.slack': 'Slack', 'tools.jira': 'Jira', 'tools.asana': 'Asana', 'tools.notion': 'Notion', 'tools.google-calendar': 'Google Calendar',
};

/**
 * PUT: owners and admins only. The write is conditional on the workspace not
 * having changed since it was read, so two admins saving at once never lose
 * a change silently (the second is asked to reload).
 */
export async function updatePolicy(workspaceId: string, userId: string, body: unknown): Promise<{ policy: MeetingPolicy; changes: PolicyChange[]; purging: boolean }> {
  const { ws, role } = await contextOf(workspaceId, userId);
  if (!can(role, 'members')) throw new WorkspaceError(403, 'Only the owner and admins can change meeting rules.');
  const before = policyOf(ws.settings?.meetings);
  const next = readPolicyPatch(body, before);
  if (typeof next === 'string') throw new WorkspaceError(400, next);
  const changes = diffPolicy(before, next);
  if (!changes.length) return { policy: before, changes, purging: false };
  const r = await Workspace.updateOne({ _id: ws._id, updatedAt: ws.updatedAt }, { $set: { 'settings.meetings': next } });
  if (!r.modifiedCount) throw new WorkspaceError(409, 'Someone else just changed these rules. Reload to see them.', 'stale');
  forgetPolicyCache(String(ws._id));
  await MeetingPolicyAudit.create({ workspaceId: ws._id, actorId: new mongoose.Types.ObjectId(userId), changes });
  void recordActivity({
    actorId: userId, action: 'workspace.settings', target: { kind: 'workspace', id: ws._id, name: ws.name }, where: { workspaceId: ws._id },
    detail: `Meeting rules: ${changes.map((c) => LABEL[c.key] ?? c.key).join(', ')}`,
  });
  const purging = retentionShortened(before, next);
  if (purging) purgeLater(String(ws._id));
  return { policy: next, changes, purging };
}
