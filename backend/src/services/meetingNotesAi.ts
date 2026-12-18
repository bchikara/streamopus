import type { LlmClient } from './llm';
import type { JsonSchema } from './llm/types';
import type { ActionItem, NoteItem, NoteLine, NotePerson, WrittenNotes } from '../utils/meetingNotes';
import { dueDateIn } from '../utils/meetingNotes';
import { clockOf } from '../utils/meetingNotesText';

/**
 * The language-model layer over meetings (same pattern as quoteAi.ts and
 * retakeRefine.ts): it writes the notes from the transcript, and answers a
 * question across the person's meetings from the matching moments only. Off
 * until ANTHROPIC_API_KEY is set: `llm.available` is false and the routes
 * answer 503 'ai-unavailable'; the page keeps the notes read by rules
 * (utils/meetingNotes.ts) and the keyword results. Takes the client as an
 * argument so checks pass a fake one and nothing reaches the network.
 */

/** Characters of transcript sent for notes (long meetings keep the start and end). */
const NOTES_BUDGET = 60_000;
const ASK_MOMENTS = 30;

const notesSchema: JsonSchema = {
  type: 'object', additionalProperties: false, required: ['summary', 'decisions', 'actions'],
  properties: {
    summary: { type: 'string', description: 'Three to five plain sentences on what was discussed' },
    decisions: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['text', 'line'], properties: { text: { type: 'string' }, line: { type: 'integer', description: 'Line number it came from' } } },
    },
    actions: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['text', 'owner', 'due', 'line'],
        properties: {
          text: { type: 'string', description: 'What will be done, starting with a verb' },
          owner: { type: 'string', description: 'Exactly one of the participant names given, or empty when nobody was named' },
          due: { type: 'string', description: 'The words used for the deadline ("by Friday"), or empty' },
          line: { type: 'integer' },
        },
      },
    },
  },
};

const NOTES_SYSTEM = 'You write meeting notes from a transcript. Only use what was said; never invent a task, a name or a date. '
  + 'Decisions are things the group settled. Action items are things someone committed to or was asked to do. '
  + 'The owner must be one of the participants listed, the person who will do it, or empty. Cite the line number each item came from. '
  + 'A room name in parentheses before a speaker means the line was said in that breakout room; the summary says what each room discussed.';

export function notesPrompt(lines: ReadonlyArray<NoteLine>, people: ReadonlyArray<NotePerson>): string {
  const numbered = lines.map((l, i) => `[${i}] ${clockOf(l.startMs)} ${l.room ? `(${l.room}) ` : ''}${l.name}: ${l.text}`);
  let body = numbered.join('\n');
  if (body.length > NOTES_BUDGET) {
    const half = Math.floor(NOTES_BUDGET / 2);
    body = `${body.slice(0, half)}\n[...]\n${body.slice(-half)}`;
  }
  return `Participants: ${people.map((p) => p.name).join(', ') || 'unknown'}\n\n<transcript>\n${body}\n</transcript>`;
}

interface AiNotes {
  summary: string;
  decisions: Array<{ text: string; line: number }>;
  actions: Array<{ text: string; owner: string; due: string; line: number }>;
}

/** The notes written by the model, mapped back to lines, people and dates. Throws LlmError('unavailable') without a key. */
export async function writeNotesAi(
  llm: LlmClient, userId: string,
  m: { lines: ReadonlyArray<NoteLine>; people: ReadonlyArray<NotePerson>; startedAt: Date },
): Promise<WrittenNotes> {
  const { lines, people } = m;
  const names = new Set(people.map((p) => p.name));
  const { value } = await llm.generateJson<AiNotes>({
    userId, feature: 'meeting-notes', system: NOTES_SYSTEM, user: notesPrompt(lines, people), schema: notesSchema, maxTokens: 3000,
    check: (v) => ([...v.decisions, ...v.actions].every((x) => x.line >= 0 && x.line < lines.length)
      && v.actions.every((a) => !a.owner || names.has(a.owner)) ? null : 'Use only the line numbers and participant names given.'),
  });
  const at = (i: number) => lines[i];
  const decisions: NoteItem[] = value.decisions.map((d, k) => ({ id: `d-ai-${k}`, text: d.text, lineId: at(d.line)?.id, startMs: at(d.line)?.startMs }));
  const actions: ActionItem[] = value.actions.map((a, k) => {
    const who = people.find((p) => p.name === a.owner);
    const due = a.due ? dueDateIn(a.due, m.startedAt) : null;
    return {
      id: `a-ai-${k}`, text: a.text, lineId: at(a.line)?.id, startMs: at(a.line)?.startMs, done: false,
      ...(who ? { owner: who.name, ownerUserId: who.userId } : {}),
      ...(due ? { due: due.due, dueText: a.due } : {}),
    };
  });
  return { summary: value.summary, decisions, actions };
}

export interface AskMoment { ref: string; meetingId: string; meeting: string; when: Date; lineId: string; startMs: number; speaker: string; text: string }
export interface AskAnswer { answer: string; sources: AskMoment[] }

const askSchema: JsonSchema = {
  type: 'object', additionalProperties: false, required: ['answer', 'sources'],
  properties: {
    answer: { type: 'string', description: 'A short answer in plain words, or that the meetings do not say' },
    sources: { type: 'array', items: { type: 'string', description: 'A moment id given, e.g. m3' } },
  },
};

const ASK_SYSTEM = 'You answer a question about the person\'s past meetings using only the moments given. '
  + 'If the moments do not answer it, say so plainly. Keep it short. List the ids of the moments you used.';

export function askPrompt(question: string, moments: ReadonlyArray<AskMoment>): string {
  const body = moments.slice(0, ASK_MOMENTS)
    .map((x) => `<moment id="${x.ref}" meeting="${x.meeting.replace(/"/g, "'")}" date="${x.when.toISOString().slice(0, 10)}" at="${clockOf(x.startMs)}">${x.speaker}: ${x.text}</moment>`)
    .join('\n');
  return `${body}\n\nQuestion: ${question}`;
}

/** An answer from the moments search found; sources are checked against what was sent. */
export async function askMeetingsAi(llm: LlmClient, userId: string, question: string, moments: ReadonlyArray<AskMoment>): Promise<AskAnswer> {
  const sent = moments.slice(0, ASK_MOMENTS);
  if (!sent.length) return { answer: '', sources: [] };
  const byRef = new Map(sent.map((x) => [x.ref, x]));
  const { value } = await llm.generateJson<{ answer: string; sources: string[] }>({
    userId, feature: 'meeting-ask', tier: 'cheap', system: ASK_SYSTEM, user: askPrompt(question, sent), schema: askSchema, maxTokens: 800, effort: 'low',
    check: (v) => (v.sources.every((s) => byRef.has(s)) ? null : 'Use only the moment ids given.'),
  });
  const seen = new Set<string>();
  const sources = value.sources.filter((s) => !seen.has(s) && seen.add(s)).map((s) => byRef.get(s)).filter((x): x is AskMoment => Boolean(x));
  return { answer: value.answer, sources };
}
