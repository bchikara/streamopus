import type { AgentModel, AnswerBlock, ModelReply, TurnMessage } from './types';
import { repliesTurn } from './e2eReplies';

/**
 * The scripted model for test stacks (env AGENT_FAKE_MODEL, never in
 * production): Ask Cue runs go through the real loop, tools, steps, live
 * events and budget, but no Anthropic call is made. It reads the person's
 * recordings and connected accounts, then says it is done (nothing is
 * posted). Markers in the task steer the e2e cases: `[slow]` waits up to
 * 60 s on the first turn (to press Stop), `[fail]` makes the model fail,
 * `[tool-fail]` calls a tool twice with an input it refuses (a failed step,
 * retried the same way) and ends with nothing prepared.
 * `[replies]` runs the comment triage job (e2eReplies.ts).
 */

const USAGE = { input: 1500, output: 200, cacheRead: 9000, cacheWrite: 400 };
let seq = 0;

const say = (text: string): ModelReply => ({ content: [{ type: 'text', text }], stopReason: 'end_turn', model: 'claude-sonnet-5-5', usage: USAGE });

function taskOf(messages: TurnMessage[]): string {
  const first = messages[0];
  return first && first.role === 'user' && typeof first.content === 'string' ? first.content : '';
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason ?? new Error('aborted')); }, { once: true });
  });
}

export function e2eModel(): AgentModel {
  return async (req, signal) => {
    const task = taskOf(req.messages);
    const turn = req.messages.filter((m) => m.role === 'assistant').length + 1;
    if (task.includes('[fail]')) throw Object.assign(new Error('scripted failure'), { code: 'scripted' });
    if (turn === 1 && task.includes('[slow]')) await wait(60_000, signal);
    if (signal.aborted) throw signal.reason ?? new Error('aborted');
    if (task.includes('[tool-fail]')) {
      if (turn > 1) return say('The clips could not be read, so nothing was prepared.');
      const bad = (): AnswerBlock => ({ type: 'tool_use', id: `toolu_e2e_${++seq}`, name: 'clips_list', input: { recording_id: 'not-an-id', limit: 5 } });
      return { content: [{ type: 'text', text: 'Reading the clips.' }, bad(), bad()], stopReason: 'tool_use', model: 'claude-sonnet-5-5', usage: USAGE };
    }
    if (task.includes('[replies]')) return repliesTurn(turn, req.messages);
    if (turn > 1) return say('I looked at your recordings and connected accounts. Nothing was posted or scheduled.');
    const names = new Set(req.tools.map((t) => t.name));
    const calls: AnswerBlock[] = [];
    if (names.has('recordings_list')) calls.push({ type: 'tool_use', id: `toolu_e2e_${++seq}`, name: 'recordings_list', input: { query: '', limit: 5 } });
    if (names.has('accounts_list')) calls.push({ type: 'tool_use', id: `toolu_e2e_${++seq}`, name: 'accounts_list', input: {} });
    if (!calls.length) return say('I cannot read anything here.');
    return { content: [{ type: 'text', text: 'First I will look at your recordings and connected accounts.' }, ...calls], stopReason: 'tool_use', model: 'claude-sonnet-5-5', usage: USAGE };
  };
}
