// Standalone check for the agent's tool-use loop, with a fake model: no key, no network.
//
//   run (from backend/):  npx tsx src/services/agent/__checks__/agent-loop.check.ts
//
// Asserts: a multi-turn run calls tools and sends every result back in one
// user turn; a tool input that breaks the schema, an unknown tool and a tool
// that throws come back as is_error results (the run goes on); the tool-call
// and turn limits, the cost ceiling, the run time limit and a stop from the
// person each end the run with their own status; a refusal and a cut-off
// answer end it; events carry no tool output; the real transport model sends
// cache breakpoints on the last tool and the system prompt, a fixed tool
// order, the safety fallback, retries 429 and gives up on 400.

import assert from 'node:assert/strict';
import { runAgentLoop } from '../loop';
import { agentRequestBody, transportModel } from '../model';
import { say, scripted, use } from '../__eval__/fakeModel';
import type { LoopEvent, LoopTool, ToolResultBlock } from '../types';
import type { TransportRequest } from '../../llm/types';

let n = 0;
const ok = (cond: boolean, name: string): void => { assert.ok(cond, name); n++; };

const echo: LoopTool = {
  definition: { name: 'echo', description: 'Echo', strict: true, input_schema: { type: 'object', properties: { word: { type: 'string' } }, required: ['word'], additionalProperties: false } },
  run: async (input) => ({ ok: true, content: `echo:${String(input.word)}` }),
};
const boom: LoopTool = {
  definition: { name: 'boom', description: 'Throws', strict: true, input_schema: { type: 'object', properties: {}, required: [], additionalProperties: false } },
  run: async () => { throw new Error('secret transcript words'); },
};
const slow: LoopTool = {
  definition: { name: 'slow', description: 'Waits', strict: true, input_schema: { type: 'object', properties: {}, required: [], additionalProperties: false } },
  run: (_i, ctx) => new Promise((resolve, reject) => {
    const t = setTimeout(() => resolve({ ok: true, content: 'late' }), 5_000);
    ctx.signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('aborted')); });
  }),
};

const base = { modelId: 'claude-sonnet-5-5', system: 'sys', task: 'do it', tools: [echo, boom, slow] };

async function multiTurn(): Promise<void> {
  const fake = scripted([use([{ name: 'echo', input: { word: 'a' } }, { name: 'echo', input: { word: 'b' } }], 'Looking.'), use([{ name: 'echo', input: { word: 'c' } }]), say('All done.')]);
  const events: LoopEvent[] = [];
  const r = await runAgentLoop({ ...base, model: fake.model, onEvent: (e) => events.push(e) });
  ok(r.status === 'done' && r.turns === 3 && r.toolCalls === 3, 'multi-turn: three turns, three tool calls, done');
  ok(r.finalText === 'All done.', 'multi-turn: final text is the last answer');
  const second = fake.requests[1].messages;
  const results = second[second.length - 1].content as ToolResultBlock[];
  ok(Array.isArray(results) && results.length === 2 && results[0].content === 'echo:a' && results[1].content === 'echo:b', 'parallel calls: both results in one user turn, in order');
  ok(second[1].role === 'assistant' && (second[1].content as Array<{ type: string }>).some((b) => b.type === 'tool_use'), 'the assistant turn is sent back unchanged');
  ok(r.costUsd > 0 && r.usage.cacheRead === 18000, 'usage and cost add up across turns');
  ok(!JSON.stringify(events).includes('echo:'), 'events never carry tool output');
  ok(events[events.length - 1].type === 'end', 'the last event is end');
}

async function errorsAreResults(): Promise<void> {
  const fake = scripted([use([{ name: 'echo', input: { nope: 1 } }, { name: 'missing', input: {} }, { name: 'boom', input: {} }]), say('ok')]);
  const r = await runAgentLoop({ ...base, model: fake.model });
  const res = fake.requests[1].messages[2].content as ToolResultBlock[];
  ok(r.status === 'done', 'tool errors do not end the run');
  ok(res.every((x) => x.is_error === true), 'schema miss, unknown tool and throw are is_error results');
  ok(!res[2].content.includes('secret'), 'a thrown error message never reaches the model');
}

async function limits(): Promise<void> {
  const many = Array.from({ length: 4 }, () => ({ name: 'echo', input: { word: 'x' } }));
  let r = await runAgentLoop({ ...base, model: scripted([use(many), use(many)]).model, maxToolCalls: 6 });
  ok(r.status === 'limit' && r.reason === 'tool-calls' && r.toolCalls === 4, 'tool-call cap ends the run before going over');
  const loopForever = scripted(Array.from({ length: 10 }, () => use([{ name: 'echo', input: { word: 'x' } }])));
  r = await runAgentLoop({ ...base, model: loopForever.model, maxTurns: 3 });
  ok(r.status === 'limit' && r.reason === 'turns' && r.turns === 3, 'turn cap ends the run');
  r = await runAgentLoop({ ...base, model: scripted([use([{ name: 'echo', input: { word: 'x' } }]), use([{ name: 'echo', input: { word: 'y' } }])]).model, costCeilingUsd: 0.001 });
  ok(r.status === 'budget' && r.toolCalls === 0, 'cost ceiling stops before running more tools');
  r = await runAgentLoop({ ...base, model: scripted([{ ...say('no'), stopReason: 'refusal' }]).model });
  ok(r.status === 'refused', 'a refusal ends the run as refused');
  r = await runAgentLoop({ ...base, model: scripted([{ ...use([{ name: 'echo', input: { word: 'x' } }]), stopReason: 'max_tokens' }]).model });
  ok(r.status === 'failed' && r.reason === 'cut-off' && r.toolCalls === 0, 'a cut-off answer never runs its tools');
}

async function stopAndTimeout(): Promise<void> {
  const stop = new AbortController();
  const p = runAgentLoop({ ...base, model: scripted([use([{ name: 'slow', input: {} }])]).model, signal: stop.signal });
  setTimeout(() => stop.abort(), 50);
  const r = await p;
  ok(r.status === 'stopped', 'a stop from the person ends a running tool and the run');
  const t = await runAgentLoop({ ...base, model: scripted([use([{ name: 'slow', input: {} }])]).model, runTimeoutMs: 60 });
  ok(t.status === 'timeout', 'the run time limit ends it as timeout');
  const failing = await runAgentLoop({ ...base, model: scripted([Object.assign(new Error('x'), { code: 'overloaded' })]).model });
  ok(failing.status === 'failed' && failing.reason === 'overloaded', 'a model error ends the run as failed with its code');
}

async function transport(): Promise<void> {
  const { body, headers } = agentRequestBody({ model: 'claude-sonnet-5-5', system: 'S', tools: [echo.definition, boom.definition], messages: [{ role: 'user', content: 'hi' }], maxTokens: 1000 });
  const tools = body.tools as Array<{ name: string; cache_control?: unknown; strict?: boolean }>;
  ok(tools[0].cache_control === undefined && tools[1].cache_control !== undefined && tools.every((t) => t.strict), 'cache breakpoint on the last tool; strict tools');
  ok(JSON.stringify(body.system).includes('ephemeral') && body.cache_control !== undefined, 'system prompt cached, automatic caching for the conversation');
  ok(body.fallbacks === 'default' && headers['anthropic-beta'] === 'server-side-fallback-2026-07-01', 'safety fallback on the default model');
  ok(!('tool_choice' in body) && !('thinking' in body), 'no forced tool choice, no thinking setting (Sonnet 5.5 defaults)');
  const sent: TransportRequest[] = [];
  const answers = [{ status: 429, body: {} }, { status: 200, body: { model: 'claude-sonnet-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: 'hi' }], usage: { input_tokens: 5, output_tokens: 2, cache_read_input_tokens: 7 } } }];
  const m = transportModel({ apiKey: 'k', transport: async (req) => { sent.push(req); return answers.shift() ?? { status: 400, body: {} }; }, sleep: async () => undefined });
  const reply = await m({ model: 'claude-sonnet-5-5', system: 'S', tools: [], messages: [{ role: 'user', content: 'x' }], maxTokens: 10 }, new AbortController().signal);
  ok(sent.length === 2 && reply.usage.cacheRead === 7 && sent[0].signal !== undefined, '429 retried; usage read; the stop signal reaches the transport');
  await assert.rejects(m({ model: 'claude-sonnet-5-5', system: 'S', tools: [], messages: [], maxTokens: 10 }, new AbortController().signal), (e: Error & { code?: string }) => e.code === 'request');
  n++;
  const noKey = transportModel({ apiKey: '', transport: async () => { throw new Error('must not send'); } });
  await assert.rejects(noKey({ model: 'm', system: '', tools: [], messages: [], maxTokens: 1 }, new AbortController().signal), (e: Error & { code?: string }) => e.code === 'unavailable');
  n++;
}

async function main(): Promise<void> {
  await multiTurn();
  await errorsAreResults();
  await limits();
  await stopAndTimeout();
  await transport();
  process.stdout.write(`agent-loop: ${n} passed\n`);
}

main().catch((e: Error) => { process.stdout.write(`FAIL ${e.message}\n`); process.exit(1); });
