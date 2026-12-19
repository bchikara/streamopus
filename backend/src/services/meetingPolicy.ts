import mongoose from 'mongoose';
import Meeting from '../models/Meeting';
import Session from '../models/Session';
import User from '../models/User';
import { Project } from '../models/Project';
import { Workspace } from '../models/Workspace';
import {
  DEFAULT_POLICY, policyOf, transcribeVerdict, type MeetingPolicy, type PolicyTool, type TranscribeVerdict,
} from '../utils/meetingPolicy';
import { LlmError } from './llm';
import type { LlmClient } from './llm';
import type { AskMoment } from './meetingNotesAi';
import { personalWorkspace, workspaceRole, type WorkspaceLean } from './workspaceAccess';

/**
 * The workspace meeting policy as the routes apply it (tracker
 * mtg-admin-privacy; rules in utils/meetingPolicy.ts). A meeting is governed
 * by the workspace of its session's show, or the host's own workspace when
 * the session has no show (the same home rule as services/meetingReaders.ts).
 * The workspace is stamped on the meeting when it starts, so moving a show
 * later does not move what was said.
 *
 * Read on every chunk, ask and write; held for a few seconds per process so
 * an 8-second transcript window does not cost a policy read each time. A
 * change made through this process clears the cache at once; another
 * process sees it within POLICY_CACHE_MS.
 */

type Id = mongoose.Types.ObjectId;
type WsLean = Pick<WorkspaceLean, '_id' | 'ownerId' | 'members' | 'personalOf' | 'settings'>;

export const POLICY_CACHE_MS = 5000;
const wsCache = new Map<string, { ws: WsLean | null; at: number }>();
const homeCache = new Map<string, { wsId: string | null; at: number }>();
const MAX_CACHED = 5000;

const fresh = (at: number): boolean => Date.now() - at < POLICY_CACHE_MS;
const asId = (v: unknown): Id | null => (v && mongoose.Types.ObjectId.isValid(String(v)) ? new mongoose.Types.ObjectId(String(v)) : null);

export function forgetPolicyCache(workspaceId?: string): void {
  if (workspaceId) wsCache.delete(workspaceId); else wsCache.clear();
  homeCache.clear();
}

async function loadWs(id: unknown): Promise<WsLean | null> {
  const key = String(id);
  const hit = wsCache.get(key);
  if (hit && fresh(hit.at)) return hit.ws;
  const wid = asId(id);
  const ws = wid ? await Workspace.findById(wid).select('ownerId members personalOf settings').lean<WsLean>() : null;
  if (wsCache.size >= MAX_CACHED) wsCache.clear();
  wsCache.set(key, { ws, at: Date.now() });
  return ws;
}

/** The workspace id a session's meetings belong to: its show's, else the host's own. */
export async function workspaceIdOfSession(sessionId: unknown): Promise<string | null> {
  const key = String(sessionId);
  const hit = homeCache.get(key);
  if (hit && fresh(hit.at)) return hit.wsId;
  const s = asId(sessionId) ? await Session.findById(sessionId).select('userId projectId').lean<{ userId?: Id; projectId?: Id }>() : null;
  let wsId: string | null = null;
  if (s) {
    const show = s.projectId ? await Project.findById(s.projectId).select('userId workspaceId').lean<{ userId?: Id; workspaceId?: Id }>() : null;
    if (show?.workspaceId) wsId = String(show.workspaceId);
    else {
      const owner = show?.userId ?? s.userId;
      if (owner) wsId = String((await personalWorkspace(String(owner)))._id);
    }
  }
  if (homeCache.size >= MAX_CACHED) homeCache.clear();
  homeCache.set(key, { wsId, at: Date.now() });
  return wsId;
}

export interface PolicyContext { workspaceId: string | null; ws: WsLean | null; policy: MeetingPolicy }

/** The policy over a meeting (its stamped workspace, else its session's) or a session about to have one. */
export async function policyFor(m: { workspaceId?: unknown; sessionId: unknown }): Promise<PolicyContext> {
  let ws = m.workspaceId ? await loadWs(m.workspaceId) : null;
  if (!ws) {
    const id = await workspaceIdOfSession(m.sessionId);
    ws = id ? await loadWs(id) : null;
  }
  if (!ws) return { workspaceId: null, ws: null, policy: { ...DEFAULT_POLICY, tools: { ...DEFAULT_POLICY.tools } } };
  return { workspaceId: String(ws._id), ws, policy: policyOf(ws.settings?.meetings) };
}

const isAdminRole = (r: string | null): boolean => r === 'owner' || r === 'admin';

/** The host of a meeting in this workspace is an owner or admin there. */
export async function hostIsAdmin(ctx: PolicyContext, hostId: string): Promise<boolean> {
  if (!ctx.ws) return true;
  return isAdminRole(await workspaceRole(ctx.ws, hostId));
}

/** Someone counts as inside the meeting's workspace: its host or any member. Everyone else is an outside guest. */
export async function insideWorkspace(ctx: PolicyContext, hostId: string, userId: string): Promise<boolean> {
  if (userId === hostId || !ctx.ws) return true;
  return (await workspaceRole(ctx.ws, userId)) !== null;
}

/** Whether this speaker's words may be transcribed in this meeting under its policy. */
export async function speakerVerdict(ctx: PolicyContext, hostId: string, speakerId: string): Promise<TranscribeVerdict> {
  return transcribeVerdict(ctx.policy, { hostIsAdmin: await hostIsAdmin(ctx, hostId), speakerIsMember: await insideWorkspace(ctx, hostId, speakerId) });
}

/** A language model client that is never there: what AI writing off means, so every caller falls back to its rules. */
export const NO_LLM: LlmClient = {
  available: false,
  async generateJson(): Promise<never> { throw new LlmError('unavailable', 'AI writing is off for meetings in this workspace'); },
};

/** The client a meeting may use: the app's own, or none when its workspace turned AI writing off. */
export const llmUnder = (p: Pick<MeetingPolicy, 'aiWriting'>, llm: LlmClient): LlmClient => (p.aiWriting ? llm : NO_LLM);

/** Whether a connected tool may act on this meeting. Tools the policy does not name are allowed. */
export const toolAllowed = (p: MeetingPolicy, tool: string): boolean => !(tool in p.tools) || p.tools[tool as PolicyTool];

/**
 * Moments from past meetings that may be sent to the AI provider: only those
 * of meetings whose workspace allows AI writing. The rest still show as
 * keyword hits; they are just never put in a prompt.
 */
export async function aiAllowedMoments<T extends Pick<AskMoment, 'meetingId'>>(moments: T[]): Promise<T[]> {
  const ids = [...new Set(moments.map((x) => x.meetingId))].filter((id) => mongoose.Types.ObjectId.isValid(id));
  if (!ids.length) return moments;
  const rows = await Meeting.find({ _id: { $in: ids } }).select('workspaceId sessionId').lean<Array<{ _id: Id; workspaceId?: Id; sessionId: Id }>>();
  const ok = new Set<string>();
  for (const r of rows) if ((await policyFor(r)).policy.aiWriting) ok.add(String(r._id));
  return moments.filter((x) => ok.has(x.meetingId));
}

/** A join-link guest identity (no account of their own). */
export async function isGuestAccount(userId: string): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return true;
  const u = await User.findById(userId).select('provider').lean<{ provider?: string }>();
  return !u || u.provider === 'guest';
}
