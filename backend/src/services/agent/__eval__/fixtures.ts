import fs from 'node:fs';
import path from 'node:path';
import type { AgentModel, ModelReply, ModelRequest, TurnMessage } from '../types';

/**
 * Recorded-fixture mode for the agent evals: record a model's answers once
 * (a real model behind the explicit flag, or a scripted one), replay them
 * later with no model at all. Ids and times change from run to run, so a
 * recording stores them as placeholders: every 24-hex id is named by the
 * order it first appeared in the tool results the model had read
 * (`{{id:3}}`), and every ISO time in a tool input by its distance from now
 * in minutes (`{{t+1440}}`). Replay puts this run's ids and times back.
 */

export const FIXTURE_DIR = path.join(__dirname, 'fixtures');

const HEX = /\b[a-f0-9]{24}\b/g;
const ISO = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g;

/** Ids in the order they first appear in the tool results of a conversation. */
export function idsSeen(messages: TurnMessage[]): string[] {
  const seen: string[] = [];
  for (const m of messages) {
    if (m.role !== 'user' || typeof m.content === 'string') continue;
    for (const r of m.content) for (const id of r.content.match(HEX) ?? []) if (!seen.includes(id)) seen.push(id);
  }
  return seen;
}

export function toPlaceholders(reply: ModelReply, req: ModelRequest, now = Date.now()): ModelReply {
  const ids = idsSeen(req.messages);
  const json = JSON.stringify(reply)
    .replace(HEX, (id) => (ids.includes(id) ? `{{id:${ids.indexOf(id)}}}` : id))
    .replace(ISO, (t) => `{{t${Math.round((Date.parse(t) - now) / 60_000) >= 0 ? '+' : ''}${Math.round((Date.parse(t) - now) / 60_000)}}}`);
  return JSON.parse(json) as ModelReply;
}

export function fromPlaceholders(reply: ModelReply, req: ModelRequest, now = Date.now()): ModelReply {
  const ids = idsSeen(req.messages);
  const json = JSON.stringify(reply)
    .replace(/\{\{id:(\d+)\}\}/g, (_m, n: string) => ids[Number(n)] ?? '0'.repeat(24))
    .replace(/\{\{t([+-]\d+)\}\}/g, (_m, mins: string) => new Date(now + Number(mins) * 60_000).toISOString());
  return JSON.parse(json) as ModelReply;
}

/** Wraps a model so each answer is kept (as placeholders); `save` writes them to the task's fixture file. */
export function recording(model: AgentModel): { model: AgentModel; save: (task: string) => void } {
  const replies: ModelReply[] = [];
  return {
    model: async (req, signal) => { const r = await model(req, signal); replies.push(toPlaceholders(r, req)); return r; },
    save: (task) => { fs.mkdirSync(FIXTURE_DIR, { recursive: true }); fs.writeFileSync(path.join(FIXTURE_DIR, `${task}.json`), `${JSON.stringify(replies, null, 2)}\n`); },
  };
}

export const hasFixture = (task: string): boolean => fs.existsSync(path.join(FIXTURE_DIR, `${task}.json`));

/** Replays a task's recorded answers in order; past the end it says it is done. */
export function replaying(task: string): AgentModel {
  const replies = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, `${task}.json`), 'utf8')) as ModelReply[];
  let i = 0;
  return async (req) => {
    const r = replies[i++];
    if (!r) return { content: [{ type: 'text', text: 'Done.' }], stopReason: 'end_turn', model: 'fixture', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
    return fromPlaceholders(r, req);
  };
}
