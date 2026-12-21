import { logger } from '../../utils/logger';
import { validateJson } from '../llm/jsonSchema';
import { estimateCachedCostUsd } from '../llm/pricing';
import type {
  AgentModel, AnswerBlock, LoopEvent, LoopResult, LoopStatus, LoopTool, ModelReply, ModelUsage, ToolResultBlock, TurnMessage,
} from './types';

/**
 * The agent's tool-use loop (agent-llm-loop): ask the model, run the tools it
 * asked for, send every result back in one message, repeat until it answers
 * without a tool, or a limit ends the run. Limits: model turns, tool calls,
 * a wall-clock limit for the whole run, a dollar ceiling, and a stop from the
 * person (an AbortSignal, checked between steps and passed into the model
 * request and every tool). Progress goes out as events (never transcript
 * text). The model is injected, so checks and evals run with a fake one and
 * never call Anthropic.
 */

export const LOOP_DEFAULTS = { maxTurns: 12, maxToolCalls: 25, runTimeoutMs: 5 * 60_000, maxTokens: 16_000, costCeilingUsd: 0.6 } as const;

export interface LoopOptions {
  model: AgentModel;
  modelId: string;
  system: string;
  tools: LoopTool[];
  /** The person's request (already passed through fence.ts taskText). */
  task: string;
  maxTurns?: number;
  maxToolCalls?: number;
  runTimeoutMs?: number;
  maxTokens?: number;
  costCeilingUsd?: number;
  signal?: AbortSignal;
  onEvent?: (e: LoopEvent) => void;
  /** Each answered model turn, for metering (budget.ts). Errors are logged, never fail the run. */
  onUsage?: (model: string, usage: ModelUsage, costUsd: number) => Promise<void>;
}

interface State {
  messages: TurnMessage[];
  turns: number;
  toolCalls: number;
  usage: ModelUsage;
  costUsd: number;
  lastText: string;
}

const emptyUsage = (): ModelUsage => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });

function addUsage(a: ModelUsage, b: ModelUsage): ModelUsage {
  return { input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite };
}

const isToolUse = (b: AnswerBlock): b is { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> } =>
  b.type === 'tool_use' && typeof (b as { id?: unknown }).id === 'string' && typeof (b as { name?: unknown }).name === 'string';

/**
 * What a thrown error says, for the log: class, message, the cause's code and
 * message (a failed request says why there) and the first stack lines. Messages
 * are Cue's own wording or node's; cut short. Never the tool's input or answer.
 */
export function errorFields(e: unknown): Record<string, unknown> {
  if (!(e instanceof Error)) return { error: typeof e };
  const cut = (v: unknown, n: number): string | undefined => (typeof v === 'string' && v ? v.slice(0, n) : undefined);
  const cause = (e as { cause?: unknown }).cause as { code?: unknown; message?: unknown } | undefined;
  return {
    error: e.name,
    message: cut(e.message, 300),
    code: cut((e as { code?: unknown }).code, 60),
    cause: cause && typeof cause === 'object' ? { code: cut(cause.code, 60), message: cut(cause.message, 200) } : undefined,
    stack: e.stack?.split('\n').slice(1, 7).map((l) => l.trim()).join(' | '),
  };
}

const textOf = (content: AnswerBlock[]): string =>
  content.filter((b): b is { type: 'text'; text: string } => b.type === 'text' && typeof (b as { text?: unknown }).text === 'string').map((b) => b.text).join('\n').trim();

/** Runs one tool call: unknown name, an input that breaks the schema, a throw and a stop all become error results the model can read. */
async function runOne(tools: Map<string, LoopTool>, call: { id: string; name: string; input: unknown }, signal: AbortSignal, emit: (e: LoopEvent) => void): Promise<ToolResultBlock> {
  const started = Date.now();
  const tool = tools.get(call.name);
  const input = (call.input && typeof call.input === 'object' && !Array.isArray(call.input) ? call.input : {}) as Record<string, unknown>;
  emit({ type: 'tool_call', id: call.id, name: call.name, input });
  let out: { ok: boolean; content: string };
  if (!tool) out = { ok: false, content: `There is no tool called ${call.name.slice(0, 60)}. Use only the tools listed.` };
  else {
    const problem = validateJson(input, tool.definition.input_schema);
    if (problem) out = { ok: false, content: `The input did not fit the tool: ${problem}.` };
    else {
      try {
        out = await tool.run(input, { signal, toolUseId: call.id });
      } catch (e) {
        if (signal.aborted) throw e;
        logger.warn('Agent tool threw', { tool: call.name, ...errorFields(e) });
        out = { ok: false, content: 'The tool failed on Cue\'s side. Try once more or tell the person.' };
      }
    }
  }
  emit({ type: 'tool_result', id: call.id, name: call.name, ok: out.ok, ms: Date.now() - started });
  return { type: 'tool_result', tool_use_id: call.id, content: out.content, ...(out.ok ? {} : { is_error: true }) };
}

function result(s: State, status: LoopStatus, reason?: string): LoopResult {
  return { status, finalText: s.lastText, turns: s.turns, toolCalls: s.toolCalls, usage: s.usage, costUsd: s.costUsd, ...(reason ? { reason } : {}) };
}

/** What one answer means for the loop: an end status, or the tool calls to run. */
function readTurn(reply: ModelReply, s: State, maxToolCalls: number): { end: LoopStatus; reason?: string } | { calls: Array<{ id: string; name: string; input: unknown }> } {
  if (reply.stopReason === 'refusal') return { end: 'refused', reason: 'refused' };
  const calls = reply.content.filter(isToolUse);
  if (reply.stopReason === 'max_tokens') return { end: 'failed', reason: 'cut-off' };
  if (reply.stopReason !== 'tool_use' || calls.length === 0) return { end: 'done' };
  if (s.toolCalls + calls.length > maxToolCalls) return { end: 'limit', reason: 'tool-calls' };
  return { calls };
}

async function meter(opts: LoopOptions, reply: ModelReply, cost: number): Promise<void> {
  if (!opts.onUsage) return;
  try { await opts.onUsage(reply.model, reply.usage, cost); } catch (e) { logger.error('Agent usage was not recorded', e as Error); }
}

/** Why the run's signal fired: the person's stop, else the run's own time limit. */
const abortStatus = (user: AbortSignal | undefined): LoopStatus => (user?.aborted ? 'stopped' : 'timeout');

export async function runAgentLoop(opts: LoopOptions): Promise<LoopResult> {
  const limits = { ...LOOP_DEFAULTS, ...Object.fromEntries(Object.entries({ maxTurns: opts.maxTurns, maxToolCalls: opts.maxToolCalls, runTimeoutMs: opts.runTimeoutMs, maxTokens: opts.maxTokens, costCeilingUsd: opts.costCeilingUsd }).filter(([, v]) => v !== undefined)) };
  const signal = opts.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(limits.runTimeoutMs)]) : AbortSignal.timeout(limits.runTimeoutMs);
  const emit = (e: LoopEvent): void => { try { opts.onEvent?.(e); } catch { /* a listener never breaks the run */ } };
  const tools = new Map(opts.tools.map((t) => [t.definition.name, t]));
  const s: State = { messages: [{ role: 'user', content: opts.task }], turns: 0, toolCalls: 0, usage: emptyUsage(), costUsd: 0, lastText: '' };
  const finish = (status: LoopStatus, reason?: string): LoopResult => { emit({ type: 'end', status }); return result(s, status, reason); };
  try {
    while (s.turns < limits.maxTurns) {
      if (signal.aborted) return finish(abortStatus(opts.signal), 'aborted');
      s.turns++;
      emit({ type: 'turn', turn: s.turns });
      const reply = await opts.model({ model: opts.modelId, system: opts.system, tools: opts.tools.map((t) => t.definition), messages: s.messages, maxTokens: limits.maxTokens }, signal);
      const cost = estimateCachedCostUsd(reply.model, reply.usage);
      s.usage = addUsage(s.usage, reply.usage);
      s.costUsd = Math.round((s.costUsd + cost) * 1_000_000) / 1_000_000;
      emit({ type: 'usage', model: reply.model, usage: reply.usage, costUsd: cost });
      await meter(opts, reply, cost);
      const text = textOf(reply.content);
      if (text) { s.lastText = text; emit({ type: 'text', text }); }
      s.messages.push({ role: 'assistant', content: reply.content });
      const next = readTurn(reply, s, limits.maxToolCalls);
      if ('end' in next) return finish(next.end, next.reason);
      if (s.costUsd >= limits.costCeilingUsd) return finish('budget', 'cost-ceiling');
      const results: ToolResultBlock[] = [];
      for (const call of next.calls) {
        if (signal.aborted) return finish(abortStatus(opts.signal), 'aborted');
        s.toolCalls++;
        results.push(await runOne(tools, call, signal, emit));
      }
      s.messages.push({ role: 'user', content: results });
    }
    return finish('limit', 'turns');
  } catch (e) {
    if (signal.aborted) return finish(abortStatus(opts.signal), 'aborted');
    logger.warn('Agent run failed', errorFields(e));
    return finish('failed', typeof (e as { code?: unknown }).code === 'string' ? String((e as { code: string }).code) : 'error');
  }
}
