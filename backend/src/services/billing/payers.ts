import mongoose from 'mongoose';
import type { Request } from 'express';
import { Clip } from '../../models/Clip';
import { EngageComment } from '../../models/EngageComment';
import { Edit, Recording } from '../../models/Project';
import { PublisherDraft } from '../../models/PublisherDraft';
import Session from '../../models/Session';
import { SocialAccount } from '../../models/SocialAccount';
import { SocialPost } from '../../models/SocialPost';
import { Workspace } from '../../models/Workspace';
import { showPayerId } from '../export/proCodecLimits';
import { currentWorkspace } from '../workspaceAccess';

/**
 * Who pays for a request, worked out from the RESOURCE it acts on (security
 * review 2026-12-19): a recording, clip or edit by its show (showPayerId: the
 * show's workspace owner, or its maker), a post, draft, comment or social
 * account by its workspace's owner, a session by its show or host. Never
 * from whichever workspace the caller has switched to, so being a member of
 * a paid workspace never unlocks an expired one's work, and the reverse.
 *
 * A resolver answers null when the resource does not exist (or the id is not
 * one): the gate then lets the handler answer its own 404.
 */

export type PayerResolver = (req: Request) => Promise<string | null>;

type Id = mongoose.Types.ObjectId;
const valid = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);
const bodyOf = (req: Request): Record<string, unknown> => (req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {});

export async function workspaceOwner(wsId: unknown): Promise<string | null> {
  if (!wsId || !mongoose.Types.ObjectId.isValid(String(wsId))) return null;
  const ws = await Workspace.findById(String(wsId)).select('ownerId').lean<{ ownerId?: Id } | null>();
  return ws?.ownerId ? String(ws.ownerId) : null;
}

async function projectPayer(doc: { projectId?: Id } | null): Promise<string | null> {
  return doc?.projectId ? showPayerId(doc.projectId) : null;
}

export const recordingPayer = async (id: unknown): Promise<string | null> =>
  valid(id) ? projectPayer(await Recording.findById(id).select('projectId').lean<{ projectId?: Id } | null>()) : null;

export const clipPayer = async (id: unknown): Promise<string | null> =>
  valid(id) ? projectPayer(await Clip.findById(id).select('projectId').lean<{ projectId?: Id } | null>()) : null;

export const editPayer = async (id: unknown): Promise<string | null> =>
  valid(id) ? projectPayer(await Edit.findById(id).select('projectId').lean<{ projectId?: Id } | null>()) : null;

/** A session's payer: its show's (workspace owner or maker), else its host. */
export async function sessionPayerOf(id: unknown): Promise<string | null> {
  if (!valid(id)) return null;
  const s = await Session.findById(id).select('userId projectId').lean<{ userId?: Id; projectId?: Id } | null>();
  if (!s) return null;
  return (s.projectId ? await showPayerId(s.projectId) : null) ?? (s.userId ? String(s.userId) : null);
}

/**
 * A meeting's payer (its notes, connector autopilot, memory): the owner of the
 * workspace the meeting was stamped with, else its session's payer. Null when
 * neither is found, which every caller treats as "not allowed".
 */
export async function meetingPayerOf(m: { workspaceId?: unknown; sessionId?: unknown } | null): Promise<string | null> {
  if (!m) return null;
  return (await workspaceOwner(m.workspaceId)) ?? (await sessionPayerOf(m.sessionId == null ? null : String(m.sessionId)));
}

async function ownerOfDocWorkspace(found: { workspaceId?: Id } | null): Promise<string | null> {
  return found ? workspaceOwner(found.workspaceId) : null;
}

/** Resolvers for the routes the gates guard (routes/*.ts). */
export const PAYER = {
  /** `/recordings/:id/...` */
  recordingParam: ((req) => recordingPayer(req.params.id)) as PayerResolver,
  /** `{ recordingId }` in the body (clip detection, directed clips, moments). */
  recordingBody: ((req) => recordingPayer(bodyOf(req).recordingId)) as PayerResolver,
  /** `/clips/:id/...` */
  clipParam: ((req) => clipPayer(req.params.id)) as PayerResolver,
  /** `{ clipId }` or `{ recordingId }` in the body (audiogram). */
  clipOrRecordingBody: (async (req) => {
    const b = bodyOf(req);
    return valid(b.clipId) ? clipPayer(b.clipId) : recordingPayer(b.recordingId);
  }) as PayerResolver,
  /** `/edits/:id/...` */
  editParam: ((req) => editPayer(req.params.id)) as PayerResolver,
  /** `/workspaces/:id/...` */
  workspaceParam: ((req) => workspaceOwner(req.params.id)) as PayerResolver,
  /** `/sessions/:id/...` */
  sessionParam: ((req) => sessionPayerOf(req.params.id)) as PayerResolver,
  /** `{ sessionId }` in the body (going live on social platforms). */
  sessionBody: ((req) => sessionPayerOf(bodyOf(req).sessionId)) as PayerResolver,
  /** `{ projectId }` in the body (a new take in a show). */
  projectBody: (async (req) => { const id = bodyOf(req).projectId; return valid(id) ? showPayerId(id) : null; }) as PayerResolver,
  /** `/webinars/session/:sessionId` */
  sessionIdParam: ((req) => sessionPayerOf(req.params.sessionId)) as PayerResolver,
  /** `/social/posts/:id/...` */
  postParam: (async (req) => valid(req.params.id) ? ownerOfDocWorkspace(await SocialPost.findById(req.params.id).select('workspaceId').lean<{ workspaceId?: Id } | null>()) : null) as PayerResolver,
  /** `/social/publisher/drafts/:id/...` */
  draftParam: (async (req) => valid(req.params.id) ? ownerOfDocWorkspace(await PublisherDraft.findById(req.params.id).select('workspaceId').lean<{ workspaceId?: Id } | null>()) : null) as PayerResolver,
  /** `/engage/comments/:id/...` */
  commentParam: (async (req) => valid(req.params.id) ? ownerOfDocWorkspace(await EngageComment.findById(req.params.id).select('workspaceId').lean<{ workspaceId?: Id } | null>()) : null) as PayerResolver,
  /** `/social/publisher/accounts/:id` and `/engage/accounts/:id/...` (a connected social account) */
  socialAccountParam: (async (req) => valid(req.params.id) ? ownerOfDocWorkspace(await SocialAccount.findById(req.params.id).select('workspaceId').lean<{ workspaceId?: Id } | null>()) : null) as PayerResolver,
  /**
   * Work the handler creates in the caller's current workspace (new posts,
   * drips, a Publisher run, a sentiment read): the resource IS that workspace,
   * so its owner pays. The handler itself refuses sources from elsewhere.
   */
  targetWorkspace: (async (req) => {
    const userId = req.user?.userId;
    if (!userId) return null;
    const { ws } = await currentWorkspace(String(userId));
    return ws.ownerId ? String(ws.ownerId) : String(userId);
  }) as PayerResolver,
  /** Something the account makes for itself (a new session is the caller's own until it joins a show): the caller pays. */
  self: (async (req) => (req.user?.userId ? String(req.user.userId) : null)) as PayerResolver,
} as const;

/**
 * The show a gated request acts on, for the resolvers that name one
 * (recording, clip, edit, a new take's show): the AI gate refuses show guests
 * on it (middleware/planGate.ts; services/access/guests.ts). Workspace-level
 * resolvers are absent: a guest is not a member, so those handlers refuse
 * them already.
 */
type ProjectResolver = (req: Request) => Promise<unknown>;
async function recProject(id: unknown): Promise<unknown> {
  return valid(id) ? (await Recording.findById(id).select('projectId').lean<{ projectId?: Id } | null>())?.projectId ?? null : null;
}
async function clipProject(id: unknown): Promise<unknown> {
  return valid(id) ? (await Clip.findById(id).select('projectId').lean<{ projectId?: Id } | null>())?.projectId ?? null : null;
}
async function editProject(id: unknown): Promise<unknown> {
  return valid(id) ? (await Edit.findById(id).select('projectId').lean<{ projectId?: Id } | null>())?.projectId ?? null : null;
}
export const SHOW_OF = new Map<PayerResolver, ProjectResolver>([
  [PAYER.recordingParam, (req) => recProject(req.params.id)],
  [PAYER.recordingBody, (req) => recProject(bodyOf(req).recordingId)],
  [PAYER.clipParam, (req) => clipProject(req.params.id)],
  [PAYER.clipOrRecordingBody, (req) => (valid(bodyOf(req).clipId) ? clipProject(bodyOf(req).clipId) : recProject(bodyOf(req).recordingId))],
  [PAYER.editParam, (req) => editProject(req.params.id)],
  [PAYER.projectBody, async (req) => bodyOf(req).projectId],
]);
