import { FENCE_OPEN } from './fence';
import type { AnswerBlock, ModelReply, ToolResultBlock, TurnMessage } from './types';

/**
 * The `[replies]` case of the test-stack model (e2eModel.ts, AGENT_FAKE_MODEL
 * only): the comment triage job with no Anthropic call. Turn 1 lists the
 * inbox, turn 2 drafts a reply for every comment that may be answered, turn 3
 * prepares ONE group of replies (the approval card the e2e spec reviews),
 * then it ends. It reads only the trusted part of each tool result.
 */

const USAGE = { input: 1500, output: 200, cacheRead: 9000, cacheWrite: 400 };
let seq = 0;

const say = (text: string): ModelReply => ({ content: [{ type: 'text', text }], stopReason: 'end_turn', model: 'claude-sonnet-5-5', usage: USAGE });
const use = (calls: Array<{ name: string; input: Record<string, unknown> }>): ModelReply => ({
  content: calls.map((c): AnswerBlock => ({ type: 'tool_use', id: `toolu_e2e_r${++seq}`, name: c.name, input: c.input })), stopReason: 'tool_use', model: 'claude-sonnet-5-5', usage: USAGE,
});

function trustedResults(m: TurnMessage | undefined): Array<Record<string, unknown>> {
  if (!m || m.role !== 'user' || typeof m.content === 'string') return [];
  return (m.content as ToolResultBlock[]).filter((r) => !r.is_error).map((r) => {
    try { return JSON.parse(r.content.split(FENCE_OPEN)[0].trim()) as Record<string, unknown>; } catch { return {}; }
  });
}

export function repliesTurn(turn: number, messages: TurnMessage[]): ModelReply {
  if (turn === 1) return use([{ name: 'comments_list', input: { filter: 'todo', limit: 10 } }]);
  const last = trustedResults(messages[messages.length - 1]);
  if (turn === 2) {
    const rows = (Array.isArray(last[0]?.comments) ? last[0].comments : []) as Array<Record<string, unknown>>;
    const ids = rows.filter((c) => c.never_answer !== true).map((c) => String(c.comment_id)).slice(0, 5);
    return ids.length ? use(ids.map((id) => ({ name: 'comment_draft_reply', input: { comment_id: id } }))) : say('No comments wait for a reply.');
  }
  if (turn === 3) {
    // A question gets no rule draft (no AI key on test stacks): the model writes those itself.
    const replies = last.filter((r) => r.comment_id).map((r) => ({ comment_id: String(r.comment_id), text: r.category === 'question' ? 'Great question, I use a Shure SM7B.' : '' }));
    return replies.length ? use([{ name: 'comments_send_replies', input: { replies } }]) : say('I could not draft any replies.');
  }
  return say('I drafted replies to your new comments. They wait for your approval in one list; nothing was sent.');
}
