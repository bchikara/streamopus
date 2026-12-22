import mongoose from 'mongoose';
import { Project } from '../../models/Project';
import Session from '../../models/Session';
import Meeting from '../../models/Meeting';
import MeetingMemory from '../../models/MeetingMemory';
import { SocialPost } from '../../models/SocialPost';
import { IN_TRASH, canPurge, canTrash, daysLeft, purgeAt, type TrashKind } from '../../utils/trashRules';
import type { WorkspaceRole } from '../../utils/workspaceRoles';
import type { WorkspaceScope } from '../workspaceAccess';

/**
 * The Trash rows of the soft-deleted kinds (agent-soft-delete), for
 * list.ts: the current workspace's shows and posts (editors and up, like
 * takes), and the caller's own sessions, meetings and memory items (only the
 * host deleted them, so only the host sees them; a viewer has these too).
 * Memory that went with its meeting is not listed on its own.
 */

type Id = mongoose.Types.ObjectId;
const MAX_ROWS = 500;
const POST_NAME: Record<string, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', x: 'X' };

export interface SoftRow { kind: TrashKind; id: Id; name: string; where: string; deletedAt: Date; deletedBy?: Id; role: WorkspaceRole }

interface Base { _id: Id; deletedAt: Date; deletedBy?: Id }

async function workspaceRows(scope: WorkspaceScope): Promise<SoftRow[]> {
  if (!canTrash(scope.role)) return [];
  const [shows, posts] = await Promise.all([
    Project.find({ ...scope.filter, ...IN_TRASH }).select('name deletedAt deletedBy').sort({ deletedAt: -1 }).limit(MAX_ROWS).lean<Array<Base & { name?: string }>>(),
    SocialPost.find({ workspaceId: scope.ws._id, ...IN_TRASH }).select('platform accountName source.name deletedAt deletedBy').sort({ deletedAt: -1 }).limit(MAX_ROWS)
      .lean<Array<Base & { platform: string; accountName?: string; source?: { name?: string } }>>(),
  ]);
  return [
    ...shows.map((r) => ({ kind: 'show' as const, id: r._id, name: r.name || 'Untitled show', where: 'Library', deletedAt: r.deletedAt, deletedBy: r.deletedBy, role: scope.role })),
    ...posts.map((r) => ({ kind: 'post' as const, id: r._id, name: r.source?.name || 'Post', where: `${POST_NAME[r.platform] ?? r.platform}${r.accountName ? `, ${r.accountName}` : ''}`, deletedAt: r.deletedAt, deletedBy: r.deletedBy, role: scope.role })),
  ];
}

async function ownRows(userId: string): Promise<SoftRow[]> {
  const uid = new mongoose.Types.ObjectId(userId);
  const [sessions, meetings, memory] = await Promise.all([
    Session.find({ userId: uid, ...IN_TRASH, trashedWith: { $exists: false } }).select('name deletedAt deletedBy').sort({ deletedAt: -1 }).limit(MAX_ROWS).lean<Array<Base & { name?: string }>>(),
    Meeting.find({ userId: uid, ...IN_TRASH }).select('name deletedAt deletedBy').sort({ deletedAt: -1 }).limit(MAX_ROWS).lean<Array<Base & { name?: string }>>(),
    MeetingMemory.find({ userId: uid, ...IN_TRASH, trashedWith: { $exists: false } }).select('text meetingName deletedAt deletedBy').sort({ deletedAt: -1 }).limit(MAX_ROWS)
      .lean<Array<Base & { text?: string; meetingName?: string }>>(),
  ]);
  const own = 'owner' as const;
  return [
    ...sessions.map((r) => ({ kind: 'session' as const, id: r._id, name: r.name || 'Session', where: 'Schedule', deletedAt: r.deletedAt, deletedBy: r.deletedBy, role: own })),
    ...meetings.map((r) => ({ kind: 'meeting' as const, id: r._id, name: r.name || 'Meeting', where: 'Meetings', deletedAt: r.deletedAt, deletedBy: r.deletedBy, role: own })),
    ...memory.map((r) => ({ kind: 'memory' as const, id: r._id, name: (r.text || 'Memory item').slice(0, 120), where: r.meetingName ?? '', deletedAt: r.deletedAt, deletedBy: r.deletedBy, role: own })),
  ];
}

export async function softRows(userId: string, scope: WorkspaceScope): Promise<SoftRow[]> {
  const [team, own] = await Promise.all([workspaceRows(scope), ownRows(userId)]);
  return [...team, ...own];
}

/** One row in the list's shape (no size: these hold no files of their own beyond a show's takes). */
export function softItem(r: SoftRow, userId: string, names: Map<string, string>, now: number) {
  return {
    kind: r.kind, id: String(r.id), name: r.name, where: r.where, deletedAt: r.deletedAt.toISOString(), purgeAt: purgeAt(r.deletedAt).toISOString(),
    daysLeft: daysLeft(r.deletedAt, now), deletedBy: r.deletedBy ? names.get(String(r.deletedBy)) ?? null : null,
    sizeBytes: 0, withEdits: 0, canPurge: canPurge(r.role, userId, r.deletedBy ? String(r.deletedBy) : null),
  };
}
