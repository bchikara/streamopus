import { recordActivity } from '../activity';
import { currentWorkspace } from '../workspaceAccess';
import { logger } from '../../utils/logger';
import type { ToolObserver } from './tools/catalog';
import type { CatalogTool } from './tools/types';

/**
 * The audit trail of an Ask Cue run (agent-actor-audit). Every tool call is
 * logged with fixed labels only (tool, tier, ok, run id; never its input or
 * any transcript text). Every write the agent made or prepared (tier 2 and
 * 3) is also a line in the workspace's activity log with `via: 'agent'` and
 * the run id, actor = the person the agent acted for. The routes the tools
 * call write their own lines too, marked agent by the agent sign-in
 * (middleware/requestOrigin.ts setRequestActor). The person's Approve or
 * Decline is their own line (`via: person`) carrying the run id.
 */

const LABEL: Record<string, string> = {
  clips_find: 'find clip moments', clip_create: 'make a clip', clip_render: 'make a clip file', posts_draft: 'draft a post',
  posts_schedule: 'schedule a post (waits for approval)', publisher_approve_draft: 'approve a Publisher draft (waits for approval)',
};

function line(userId: string, runId: string, action: 'agent.tool_called' | 'agent.action_approved' | 'agent.action_declined', tool: string, detail: string, via: 'agent' | 'person'): void {
  void (async () => {
    const { ws } = await currentWorkspace(userId);
    await recordActivity({ actorId: userId, action, target: { kind: 'agent_run', id: runId, name: LABEL[tool] ?? tool }, where: { workspaceId: ws._id }, detail, via, agentRunId: runId });
  })().catch((e: Error) => logger.warn('Agent activity not recorded', { error: e.message }));
}

/** The observer a run passes to its tools. */
export function auditObserver(userId: string, runId: string): ToolObserver {
  return async (tool: CatalogTool, _input, ok, extra) => {
    logger.info('Agent tool call', { runId, tool: tool.name, tier: tool.tier, ok });
    if (tool.tier === 1) return;
    line(userId, runId, 'agent.tool_called', tool.name, `${tool.name}: ${ok ? (extra?.confirmationId ? 'prepared, waits for approval' : 'done') : 'refused'}`, 'agent');
  };
}

/** The person's decision on a prepared action. */
export function auditDecision(userId: string, runId: string, tool: string, decision: 'approved' | 'declined', resultStatus?: number): void {
  line(userId, runId, decision === 'approved' ? 'agent.action_approved' : 'agent.action_declined', tool, `${tool}: ${decision}${resultStatus ? ` (${resultStatus})` : ''}`, 'person');
}
