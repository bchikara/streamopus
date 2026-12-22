import mongoose from 'mongoose';
import { Project } from '../../models/Project';
import Session from '../../models/Session';
import Meeting from '../../models/Meeting';
import MeetingMemory from '../../models/MeetingMemory';
import { SocialPost } from '../../models/SocialPost';
import { IN_TRASH } from '../../utils/trashRules';
import type { WorkspaceRole } from '../../utils/workspaceRoles';
import { loadWorkspace, roleForDoc, workspaceRole } from '../workspaceAccess';
import type { ActivityWhere } from '../activity';

/**
 * Who may restore or delete forever a trashed show, session, post, meeting
 * or memory item (agent-soft-delete): the same people who could delete it.
 * Shows and posts by the caller's role in their workspace (restore: editors
 * and up; delete forever: owners/admins or whoever deleted it), sessions and
 * meetings by their host only, memory by the person it belongs to. Anything
 * the caller cannot see is not found, so ids cannot be probed.
 */

type Id = mongoose.Types.ObjectId;
export type SoftKind = 'show' | 'session' | 'post' | 'meeting' | 'memory';

export interface SoftFound { kind: SoftKind; role: WorkspaceRole; deletedBy: string | null; name: string; where: ActivityWhere | null; projectId?: Id }
export type SoftLookup = { ok: true; item: SoftFound } | { ok: false; status: 404; message: string };

const missing: SoftLookup = { ok: false, status: 404, message: 'Not in your Trash.' };
const by = (v?: Id) => (v ? String(v) : null);
interface Row { _id: Id; deletedBy?: Id; userId?: Id; name?: string }

async function show(userId: string, filter: Record<string, unknown>): Promise<SoftLookup> {
  const row = await Project.findOne(filter).select('userId workspaceId name deletedBy').lean<Row & { workspaceId?: Id } | null>();
  const role = row ? await roleForDoc(userId, row) : null;
  if (!row || !role) return missing;
  return { ok: true, item: { kind: 'show', role, deletedBy: by(row.deletedBy), name: row.name ?? '', where: { doc: row }, projectId: row._id } };
}

async function post(userId: string, filter: Record<string, unknown>): Promise<SoftLookup> {
  const row = await SocialPost.findOne(filter).select('workspaceId source.name deletedBy').lean<Row & { workspaceId: Id; source?: { name?: string } } | null>();
  const ws = row ? await loadWorkspace(row.workspaceId) : null;
  const role = ws ? await workspaceRole(ws, userId) : null;
  if (!row || !role) return missing;
  return { ok: true, item: { kind: 'post', role, deletedBy: by(row.deletedBy), name: row.source?.name ?? 'Post', where: { workspaceId: row.workspaceId } } };
}

async function hosted(userId: string, kind: 'session' | 'meeting', filter: Record<string, unknown>): Promise<SoftLookup> {
  const row = kind === 'session'
    ? await Session.findOne(filter).select('userId name projectId deletedBy').lean<Row & { projectId?: Id } | null>()
    : await Meeting.findOne(filter).select('userId name workspaceId deletedBy').lean<Row & { workspaceId?: Id } | null>();
  if (!row || String(row.userId) !== userId) return missing;
  const pid = (row as { projectId?: Id }).projectId;
  const wid = (row as { workspaceId?: Id }).workspaceId;
  const where: ActivityWhere | null = pid ? { projectId: pid } : wid ? { workspaceId: wid } : null;
  return { ok: true, item: { kind, role: 'owner', deletedBy: by(row.deletedBy), name: row.name ?? '', where } };
}

/** The trashed item and the caller's role over it. */
export async function softLookup(userId: string, kind: SoftKind, id: string): Promise<SoftLookup> {
  if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(userId)) return missing;
  const filter = { _id: new mongoose.Types.ObjectId(id), ...IN_TRASH };
  if (kind === 'show') return show(userId, filter);
  if (kind === 'post') return post(userId, filter);
  if (kind === 'session' || kind === 'meeting') return hosted(userId, kind, filter);
  // Memory is private to its owner and never written to the team's activity.
  const row = await MeetingMemory.findOne({ ...filter, userId: new mongoose.Types.ObjectId(userId) }).select('_id deletedBy').lean<Row | null>();
  return row ? { ok: true, item: { kind: 'memory', role: 'owner', deletedBy: by(row.deletedBy), name: 'Memory item', where: null } } : missing;
}

export const isSoftKind = (k: string): k is SoftKind => ['show', 'session', 'post', 'meeting', 'memory'].includes(k);
