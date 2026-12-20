import { logger } from '../../utils/logger';
import { backoffMs, isRetryableStatus } from '../llm/client';
import { LLM_MODELS, LlmError, type LlmTransport, type TransportResponse } from '../llm/types';
import type { AgentModel, AnswerBlock, ModelReply, ModelRequest, ModelUsage } from './types';

/**
 * The agent's model turn over the backend's plain-REST Messages transport
 * (llm/transport.ts; the SDK is not a dependency here). Prompt caching:
 * breakpoints on the last tool and on the system prompt (both fixed per
 * run, tools in a fixed order), plus top-level automatic caching so the
 * growing conversation is read from cache on the next turn. Retries 408,
 * 429 and 5xx with the shared backoff; a stopped run aborts the request.
 */

const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

export interface TransportModelOptions {
  apiKey: string;
  transport: LlmTransport;
  timeoutMs?: number;
  maxRetries?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** The request body: cached tools and system, effort medium, and the safety fallback on the default model. */
export function agentRequestBody(req: ModelRequest): { body: Record<string, unknown>; headers: Record<string, string> } {
  const tools = req.tools.map((t, i) => (i === req.tools.length - 1 ? { ...t, cache_control: { type: 'ephemeral' as const } } : t));
  const body: Record<string, unknown> = {
    model: req.model,
    max_tokens: req.maxTokens,
    cache_control: { type: 'ephemeral' },
    system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
    tools,
    messages: req.messages,
    output_config: { effort: 'medium' },
  };
  if (req.model === LLM_MODELS.default) return { body: { ...body, fallbacks: 'default' }, headers: { 'anthropic-beta': FALLBACK_BETA } };
  return { body, headers: {} };
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function parseAgentReply(body: unknown, requested: string): ModelReply {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const content = (Array.isArray(b.content) ? b.content : []).filter((c): c is AnswerBlock => typeof c === 'object' && c !== null && typeof (c as { type?: unknown }).type === 'string');
  const u = (typeof b.usage === 'object' && b.usage !== null ? b.usage : {}) as Record<string, unknown>;
  const usage: ModelUsage = { input: num(u.input_tokens), output: num(u.output_tokens), cacheRead: num(u.cache_read_input_tokens), cacheWrite: num(u.cache_creation_input_tokens) };
  return { content, stopReason: typeof b.stop_reason === 'string' ? b.stop_reason : '', model: typeof b.model === 'string' ? b.model : requested, usage };
}

const realSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function transportModel(opts: TransportModelOptions): AgentModel {
  const timeoutMs = opts.timeoutMs ?? 90_000;
  const maxRetries = opts.maxRetries ?? 3;
  const sleep = opts.sleep ?? realSleep;
  return async (req, signal) => {
    if (!opts.apiKey.trim()) throw new LlmError('unavailable', 'Ask Cue is not set up on this server yet.');
    const { body, headers } = agentRequestBody(req);
    for (let attempt = 0; ; attempt++) {
      let res: TransportResponse | null = null;
      try {
        res = await opts.transport({ body, headers, timeoutMs, signal });
      } catch (e) {
        if (signal.aborted) throw e;
        logger.warn('Agent model request got no answer', { attempt, error: (e as Error).name });
      }
      if (res && res.status >= 200 && res.status < 300) return parseAgentReply(res.body, req.model);
      if (res && !isRetryableStatus(res.status)) throw new LlmError('request', 'The AI service refused the request.', res.status);
      if (attempt >= maxRetries || signal.aborted) throw new LlmError('overloaded', 'The AI service is busy. Try again in a minute.', res?.status);
      await sleep(backoffMs(attempt, 1_000, 20_000, res?.retryAfterSec));
    }
  };
}
