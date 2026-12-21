import mongoose from 'mongoose';
import { Export, Project, Recording, type IExport } from '../../models/Project';
import { Workspace } from '../../models/Workspace';
import { SocialPost } from '../../models/SocialPost';
import { PLATFORM_NAME } from '../social/types';
import { POST_FIELDS, type HashablePost } from '../../utils/postApprovalHash';
import { currentPostHash } from './postHash';
import { Approval, type ApprovalKind, type IApproval } from '../../models/Approval';
import { roleIn, type WorkspaceLean } from '../workspaceAccess';
import { workspaceIdOfDoc } from '../activity';
import { DRAFT, type ApprovalState } from '../../utils/approvalRules';
import type { WorkspaceRole } from '../../utils/workspaceRoles';

/**
 * What an approval is about: a finished export or a take, the show and
 * workspace it lives in (the same home as access, utils/workspaceRoles.ts),
 * its name and the app page that opens it.
 */

type Id = mongoose.Types.ObjectId;
const validId = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);

export interface ApprovalTarget {
  kind: ApprovalKind;
  id: Id;
  projectId: Id;
  recordingId?: Id;
  editId?: Id;
  docHash?: string;
  title: string;
  workspaceId: Id;
  /** Only a finished export can be approved (a take always can). */
  ready: boolean;
  /** The page an approver or the maker opens. */
  appLink: string;
}

export const isApprovalKind = (v: unknown): v is ApprovalKind => v === 'export' || v === 'take' || v === 'post';

interface ExportLean { _id: Id; projectId: Id; recordingId: Id; editId?: Id; name: string; status: IExport['status']; docHash?: string; kind?: string; resolution?: string; format?: string }
interface RecLean { _id: Id; projectId: Id; sessionId?: Id; name?: string }

async function workspaceOfShow(projectId: Id): Promise<Id | null> {
  const show = await Project.findById(projectId).select('userId workspaceId').lean<{ userId?: Id; workspaceId?: Id }>();
  return show ? workspaceIdOfDoc(show) : null;
}

/** 'completed' is the older name of 'ready' (services/export/exportStore.ts statusOf; not imported here so pure checks do not start its queues). */
const exportTitle = (x: ExportLean): string => {
  const what = x.kind === 'audio' ? `audio ${String(x.format ?? '').toUpperCase()}`.trim() : x.kind === 'video' || !x.kind ? `video ${x.resolution ?? ''}`.trim() : x.kind;
  return `${x.name || 'Export'} (${what})`;
};

export async function approvalTarget(kind: unknown, id: unknown): Promise<ApprovalTarget | null> {
  if (!isApprovalKind(kind) || !validId(id)) return null;
  if (kind === 'post') return postTarget(id);
  if (kind === 'export') {
    const x = await Export.findById(id).select('projectId recordingId editId name status docHash kind resolution format').lean<ExportLean>();
    const workspaceId = x ? await workspaceOfShow(x.projectId) : null;
    if (!x || !workspaceId) return null;
    return {
      kind, id: x._id, projectId: x.projectId, recordingId: x.recordingId, ...(x.editId ? { editId: x.editId } : {}), ...(x.docHash ? { docHash: x.docHash } : {}),
      title: exportTitle(x), workspaceId, ready: x.status === 'ready' || x.status === 'completed',
      appLink: x.editId ? `/dashboard/edit/${x.editId}?export=1` : `/dashboard/library/rec-${x.recordingId}`,
    };
  }
  const r = await Recording.findById(id).select('projectId sessionId name').lean<RecLean>();
  const workspaceId = r ? await workspaceOfShow(r.projectId) : null;
  if (!r || !workspaceId) return null;
  const page = `/dashboard/library/${r.sessionId ? String(r.sessionId) : `rec-${r._id}`}?take=${r._id}&review=1`;
  return { kind, id: r._id, projectId: r.projectId, recordingId: r._id, title: r.name || 'Recording', workspaceId, ready: true, appLink: page };
}

interface PostLean { _id: Id; projectId: Id; recordingId?: Id; workspaceId: Id; platform: string; accountName?: string; source?: { name?: string }; status: string }


/** A social post: approvable while it has not started sending (posts.ts EDITABLE). */
async function postTarget(id: string): Promise<ApprovalTarget | null> {
  const p = await SocialPost.findById(id).select(`projectId recordingId workspaceId platform accountId accountName source status aiDisclosure ${POST_FIELDS.join(' ')}`).lean<PostLean>();
  if (!p) return null;
  const where = PLATFORM_NAME[p.platform as keyof typeof PLATFORM_NAME] ?? p.platform;
  return {
    kind: 'post', id: p._id, projectId: p.projectId, ...(p.recordingId ? { recordingId: p.recordingId } : {}), workspaceId: p.workspaceId,
    // What is approved is this content: a later change makes a different hash and needs a fresh approval.
    docHash: await currentPostHash(p as unknown as HashablePost),
    title: `${where} post of ${p.source?.name || 'a video'}${p.accountName ? ` for ${p.accountName}` : ''}`,
    ready: ['scheduled', 'waiting', 'failed'].includes(p.status), appLink: `/dashboard/publish?post=${p._id}`,
  };
}

export type WorkspaceRules = Pick<WorkspaceLean, 'ownerId' | 'members'> & { _id: Id; settings?: { requireApproval?: boolean; requirePostApproval?: boolean } };

export async function workspaceRules(workspaceId: Id): Promise<WorkspaceRules | null> {
  return Workspace.findById(workspaceId).select('ownerId members settings').lean<WorkspaceRules>();
}

export const roleOf = (ws: WorkspaceRules | null, userId: string): WorkspaceRole | null => (ws ? roleIn(ws, userId) : null);

export type ApprovalRow = Pick<IApproval, 'kind' | 'targetId' | 'status' | 'round' | 'requestedBy' | 'requestedAt' | 'note' | 'approvers' | 'viaLink' | 'anyOne' | 'links' | 'history' | 'updatedAt' | 'decidedAt' | 'dueAt'> & { _id: Id };

export async function approvalRow(kind: ApprovalKind, targetId: Id): Promise<ApprovalRow | null> {
  return Approval.findOne({ kind, targetId }).lean<ApprovalRow>();
}

/** The rules' view of a stored row (none stored: Draft). */
export function stateOf(row: ApprovalRow | null): ApprovalState {
  if (!row) return DRAFT;
  return {
    status: row.status, requestedBy: row.requestedBy ? String(row.requestedBy) : null, viaLink: Boolean(row.viaLink),
    approvers: (row.approvers ?? []).map((a) => ({ userId: String(a.userId), decision: a.decision })),
    links: (row.links ?? []).map((l) => ({ key: l.key, decision: l.decision })),
    ...(row.anyOne ? { anyOne: true } : {}),
  };
}
