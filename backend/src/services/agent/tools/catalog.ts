import { renderToolResult } from '../fence';
import type { LoopTool, ToolDefinition } from '../types';
import { READ_TOOLS } from './readTools';
import { WRITE_TOOLS } from './writeTools';
import { COMMENT_TOOLS } from './commentTools';
import { CLEANUP_TOOLS } from './cleanupTools';
import type { CatalogTool, PreparedAction, ToolContext } from './types';
import type { WorkspaceRole } from '../../../utils/workspaceRoles';

/**
 * The agent's tool catalog (agent-tool-catalog): 20 job-shaped tools for the
 * first job (recording -> clips -> post drafts -> schedule), comment triage
 * and episode clean up (phase 2: commentTools.ts, cleanupTools.ts), modelled on
 * the public API's route table (routes/v1Routes.ts): each names its risk
 * tier, the least role, whether it writes and the internal routes it calls.
 * The order is fixed (cache-friendly tool list). No tool takes a URL, an
 * email address or a webhook: the agent has no outbound channel of its own.
 */

export const CATALOG: readonly CatalogTool[] = [...READ_TOOLS, ...WRITE_TOOLS, ...COMMENT_TOOLS, ...CLEANUP_TOOLS];

export interface Caller { role: WorkspaceRole; readOnly: boolean; enforce: boolean }

/**
 * The tools this person sees: viewers get reads only; a read-only account
 * (trial ended, plan lapsed) gets reads only while limits are enforced, as
 * every other gate. The routes check role and plan again on every call.
 */
export function toolsFor(c: Caller): CatalogTool[] {
  const editor = c.role === 'owner' || c.role === 'admin' || c.role === 'editor';
  return CATALOG.filter((t) => (t.minRole === 'view' || editor) && (!t.writes || !(c.readOnly && c.enforce)));
}

export const definitionOf = (t: CatalogTool): ToolDefinition => ({ name: t.name, description: t.description, input_schema: t.input, strict: true });

/** Issues the person's approval for a tier 3 action (confirm.ts). Returns what the model may know: an id and an end time, never the secret. */
export interface Confirmer {
  issue(ctx: ToolContext, tool: CatalogTool, input: Record<string, unknown>, prepared: PreparedAction): Promise<{ confirmationId: string; expiresAt: Date }>;
}

/** What every tool call shares; the loop fills in the signal and the call's id. */
export type ToolBase = Omit<ToolContext, 'toolUseId' | 'signal'>;

/** Called after each tool call (audit.ts: an activity line for writes, a step on the run). Never fails the call. */
export type ToolObserver = (tool: CatalogTool, input: Record<string, unknown>, ok: boolean, extra?: { confirmationId?: string }) => Promise<void>;

async function runTier3(tool: CatalogTool, ctx: ToolContext, input: Record<string, unknown>, confirmer: Confirmer, observe?: ToolObserver): Promise<{ ok: boolean; content: string }> {
  const prepared = tool.prepare ? await tool.prepare(ctx, input) : { error: 'This tool cannot run.' };
  if ('error' in prepared) {
    await observe?.(tool, input, false);
    return { ok: false, content: prepared.error };
  }
  const c = await confirmer.issue(ctx, tool, input, prepared);
  await observe?.(tool, input, true, { confirmationId: c.confirmationId });
  return {
    ok: true,
    content: renderToolResult({
      status: 'waiting_for_approval', confirmation_id: c.confirmationId, expires_at: c.expiresAt.toISOString(),
      note: 'Nothing was done yet. The person sees a preview in Cue and decides. Do not call this again for the same thing; tell the person it waits for their approval.',
    }, { preview: prepared.preview }),
  };
}

/** The catalog tools as loop tools, bound to one run. */
export function loopTools(tools: CatalogTool[], base: ToolBase, confirmer: Confirmer, observe?: ToolObserver): LoopTool[] {
  return tools.map((tool) => ({
    definition: definitionOf(tool),
    async run(input, { signal, toolUseId }) {
      const ctx: ToolContext = { ...base, signal, toolUseId };
      if (tool.tier === 3) return runTier3(tool, ctx, input, confirmer, observe);
      if (!tool.run) return { ok: false, content: 'This tool cannot run.' };
      const a = await tool.run(ctx, input);
      await observe?.(tool, input, a.ok);
      return a.ok ? { ok: true, content: renderToolResult(a.data, a.untrusted) } : { ok: false, content: a.error };
    },
  }));
}
