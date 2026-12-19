import type { LlmClient } from './llm';
import type { JsonSchema } from './llm/types';
import { byOwner, FOLLOW_UP_LIMITS, templateDraft, type Draft, type DraftInput, type DraftKind } from '../utils/meetingDrafts';

/**
 * The language-model version of the "do it for me" drafts (utils/meetingDrafts.ts
 * writes them by template without a key). Written from the meeting's notes
 * only, never the raw transcript, so a draft cannot bring up something the
 * host removed from the notes. Off until ANTHROPIC_API_KEY is set (the client
 * throws LlmError 'unavailable'); takes the client as an argument so checks
 * pass a fake one.
 */

const schema: JsonSchema = {
  type: 'object', additionalProperties: false, required: ['subject', 'body'],
  properties: {
    subject: { type: 'string', description: 'A short subject line, sentence case' },
    body: { type: 'string', description: 'Plain text, no Markdown symbols beyond "- " list items' },
  },
};

const ASK: Record<DraftKind, string> = {
  followup: 'Write the follow-up email the host sends to the people who were in the meeting: a two or three sentence recap, the decisions, '
    + 'and every action item grouped under its owner with its due date. Warm and short. Sign it with the host\'s name.',
  decisions: 'Write one paragraph for a decision log saying what the group settled and who follows up on what.',
  agenda: 'Write the agenda for the next meeting: check in on the open action items by owner, confirm the decisions, then room for new topics.',
};

const SYSTEM = 'You write from meeting notes. Use only what the notes say: never invent a task, a name, a date or a decision. Plain text.';

export function draftPrompt(kind: DraftKind, d: DraftInput): string {
  const actions = byOwner(d.actions).map((g) => `${g.owner}:\n${g.items.map((a) => `- ${a.text}${a.due ? ` (due ${d.dueLabel(a.due)})` : ''}${a.done ? ' (done)' : ''}`).join('\n')}`);
  return [
    `Task: ${ASK[kind]}`,
    `Meeting: ${d.meetingName} on ${d.dayLabel}. Host: ${d.host}.`,
    `<summary>\n${d.summary.trim() || '(none)'}\n</summary>`,
    `<decisions>\n${d.decisions.map((x) => `- ${x.text}`).join('\n') || '(none)'}\n</decisions>`,
    `<action_items>\n${actions.join('\n\n') || '(none)'}\n</action_items>`,
  ].join('\n\n');
}

export async function writeDraftAi(llm: LlmClient, userId: string, kind: DraftKind, d: DraftInput): Promise<Draft> {
  const { value } = await llm.generateJson<Draft>({
    userId, feature: 'meeting-drafts', system: SYSTEM, user: draftPrompt(kind, d), schema, maxTokens: 1500,
    check: (v) => (v.subject.trim() && v.body.trim() ? null : 'Write both a subject and a body.'),
  });
  const fallback = templateDraft(kind, d);
  return {
    subject: value.subject.replace(/[\r\n]+/g, ' ').trim().slice(0, FOLLOW_UP_LIMITS.subject) || fallback.subject,
    body: value.body.trim().slice(0, FOLLOW_UP_LIMITS.body) || fallback.body,
  };
}
