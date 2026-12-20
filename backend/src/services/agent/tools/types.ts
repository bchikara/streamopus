import type { JsonSchema } from '../../llm/types';
import type { InternalApi } from '../internalApi';

/**
 * A catalog tool (agent-tool-catalog). Risk tiers (agent-confirm-token):
 *  1 read: runs on its own;
 *  2 reversible write inside Cue (a clip, a post draft held on the run): runs on its own, can be undone;
 *  3 leaves Cue or cannot be undone (schedule or publish a post, approve a Publisher draft):
 *    never runs from the model. `prepare` builds a preview and the exact
 *    call; confirm.ts binds it to a single-use token only the person's click
 *    redeems.
 */
export type RiskTier = 1 | 2 | 3;

/** A post draft the agent wrote, held on the run (tier 2: nothing leaves Cue). */
export interface AgentDraft {
  id: string;
  clipId: string;
  accountId: string;
  platform: string;
  /** The platform's post fields as the composer takes them (services/social/sources.ts ComposeDraft). */
  fields: Record<string, unknown>;
}

export interface DraftStore {
  save(draft: Omit<AgentDraft, 'id'>): Promise<AgentDraft>;
  get(id: string): Promise<AgentDraft | null>;
}

export interface ToolContext {
  api: InternalApi;
  drafts: DraftStore;
  userId: string;
  runId: string;
  toolUseId: string;
  signal: AbortSignal;
}

/** A tool's answer: trusted facts (ids, numbers, states) and, apart, text other people wrote (fenced for the model, fence.ts). */
export type ToolAnswer =
  | { ok: true; data: Record<string, unknown>; untrusted?: Record<string, unknown> }
  | { ok: false; error: string };

/** What a tier 3 tool would do, for the person to approve: words for the preview and the one internal call it makes. */
export interface PreparedAction {
  summary: string;
  preview: Record<string, unknown>;
  call: { method: 'POST'; path: string; body: Record<string, unknown> };
}

export interface CatalogTool {
  name: string;
  description: string;
  tier: RiskTier;
  /** The least workspace role that may use it (role checks still run in the route). */
  minRole: 'view' | 'edit';
  /** Changes something: hidden from read-only accounts when limits are enforced. */
  writes: boolean;
  input: JsonSchema;
  /** Internal routes it may call (each must be in utils/agentRoutes.ts). */
  routes: ReadonlyArray<{ method: 'GET' | 'POST'; path: string }>;
  run?(ctx: ToolContext, input: Record<string, unknown>): Promise<ToolAnswer>;
  prepare?(ctx: ToolContext, input: Record<string, unknown>): Promise<PreparedAction | { error: string }>;
}
