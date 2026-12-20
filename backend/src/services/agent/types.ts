import type { JsonSchema } from '../llm/types';

/**
 * Shapes of the "Ask Cue" agent (reports/AI agent that operates Cue.md):
 * one tool-use loop (loop.ts) over a small catalog of job-shaped tools
 * (tools/catalog.ts) that call Cue's own REST API as the person
 * (internalApi.ts). The Messages API is reached with the same plain-REST
 * transport as every other model call (llm/transport.ts); these are the
 * request and answer shapes the loop reads, not the SDK's.
 */

/** A content block of an answer. Unknown kinds (thinking, fallback) are kept as they came and sent back unchanged. */
export type AnswerBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: string; [key: string]: unknown };

export interface ToolResultBlock { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean }

export type TurnMessage =
  | { role: 'user'; content: string | ToolResultBlock[] }
  | { role: 'assistant'; content: AnswerBlock[] };

/** A tool as sent to the model: strict schema, so the input always fits it. */
export interface ToolDefinition {
  name: string;
  description: string;
  input_schema: JsonSchema;
  strict: true;
  cache_control?: { type: 'ephemeral' };
}

export interface ModelUsage { input: number; output: number; cacheRead: number; cacheWrite: number }

export interface ModelRequest {
  model: string;
  system: string;
  tools: ToolDefinition[];
  messages: TurnMessage[];
  maxTokens: number;
}

export interface ModelReply {
  content: AnswerBlock[];
  stopReason: string;
  model: string;
  usage: ModelUsage;
}

/** One model turn. The real one is llm/transport.ts through model.ts; checks and evals pass a scripted fake. */
export type AgentModel = (req: ModelRequest, signal: AbortSignal) => Promise<ModelReply>;

/** What a tool hands back to the loop: text for the model, and whether it failed. */
export interface ToolOutcome { ok: boolean; content: string }

export interface LoopTool {
  definition: ToolDefinition;
  run(input: Record<string, unknown>, ctx: { signal: AbortSignal; toolUseId: string }): Promise<ToolOutcome>;
}

export type LoopStatus = 'done' | 'stopped' | 'timeout' | 'limit' | 'budget' | 'refused' | 'failed';

/** Progress of a run as it happens (the panel's live view; never the transcript text). */
export type LoopEvent =
  | { type: 'turn'; turn: number }
  | { type: 'text'; text: string }
  | { type: 'tool_call'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; id: string; name: string; ok: boolean; ms: number }
  | { type: 'usage'; model: string; usage: ModelUsage; costUsd: number }
  | { type: 'end'; status: LoopStatus };

export interface LoopResult {
  status: LoopStatus;
  /** The model's last words to the person, as plain text (fence.ts plainText). */
  finalText: string;
  turns: number;
  toolCalls: number;
  usage: ModelUsage;
  costUsd: number;
  /** A fixed short reason for a stop that was not `done` (never model or transcript text). */
  reason?: string;
}
