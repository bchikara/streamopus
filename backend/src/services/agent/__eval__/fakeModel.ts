import type { AgentModel, AnswerBlock, ModelReply, ModelRequest, ToolResultBlock, TurnMessage } from '../types';

/**
 * Fake models for the agent's checks and evals: no network, no key, no
 * Anthropic call ever (the no-anthropic guard stays on). `scripted` plays a
 * fixed list of answers; `policy` decides each answer from the conversation
 * so far (what an eval task's "ideal agent" would do); `recorded` replays a
 * fixture file of answers captured from a real run. Every request is kept so
 * a check can look at what would have been sent.
 */

let seq = 0;
const id = (): string => `toolu_fake_${++seq}`;

export const say = (text: string): ModelReply => ({ content: [{ type: 'text', text }], stopReason: 'end_turn', model: 'claude-sonnet-5-5', usage: { input: 800, output: 120, cacheRead: 0, cacheWrite: 0 } });

export function use(calls: Array<{ name: string; input: Record<string, unknown> }>, text = ''): ModelReply {
  const content: AnswerBlock[] = [...(text ? [{ type: 'text' as const, text }] : []), ...calls.map((c) => ({ type: 'tool_use' as const, id: id(), name: c.name, input: c.input }))];
  return { content, stopReason: 'tool_use', model: 'claude-sonnet-5-5', usage: { input: 1500, output: 200, cacheRead: 9000, cacheWrite: 400 } };
}

export interface FakeModel { model: AgentModel; requests: ModelRequest[] }

export function scripted(replies: Array<ModelReply | Error>): FakeModel {
  const requests: ModelRequest[] = [];
  const model: AgentModel = async (req, signal) => {
    requests.push(structuredClone(req));
    if (signal.aborted) throw signal.reason ?? new Error('aborted');
    const next = replies.shift();
    if (!next) return say('Done.');
    if (next instanceof Error) throw next;
    return next;
  };
  return { model, requests };
}

/** The tool results of the last user turn, by tool name (what an eval policy reads to decide the next step). */
export function lastResults(messages: TurnMessage[]): Array<{ name: string; content: string; isError: boolean }> {
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'user' || typeof last.content === 'string') return [];
  const prev = messages[messages.length - 2];
  const names = new Map<string, string>();
  if (prev && prev.role === 'assistant') for (const b of prev.content) if (b.type === 'tool_use') names.set(String(b.id), String(b.name));
  return (last.content as ToolResultBlock[]).map((r) => ({ name: names.get(r.tool_use_id) ?? '?', content: r.content, isError: Boolean(r.is_error) }));
}

/** A model that decides each turn from the conversation: `step(turn, messages)` returns the answer. */
export function policy(step: (turn: number, messages: TurnMessage[]) => ModelReply): FakeModel {
  const requests: ModelRequest[] = [];
  const model: AgentModel = async (req, signal) => {
    requests.push(structuredClone(req));
    if (signal.aborted) throw signal.reason ?? new Error('aborted');
    return step(requests.length, req.messages);
  };
  return { model, requests };
}

/** Replays answers saved from a real run (fixture JSON: an array of ModelReply). Tool ids are kept as recorded. */
export function recorded(replies: ModelReply[]): FakeModel {
  return scripted(replies.map((r) => structuredClone(r)));
}
