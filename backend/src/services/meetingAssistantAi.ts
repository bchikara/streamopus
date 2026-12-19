import type { LlmClient } from './llm';
import type { JsonSchema } from './llm/types';
import type { NoteLine } from '../utils/meetingNotes';
import type { AnswerItem } from '../utils/meetingAssistant';
import { clockOf } from '../utils/meetingNotesText';
import type { AskMoment } from './meetingNotesAi';

/**
 * The language-model answer of the live meeting assistant: a question over
 * the meeting's transcript so far (or the part the question is about) and
 * the matching moments of the asker's past meetings. Same pattern as
 * meetingNotesAi.ts: takes the client as an argument so the check passes a
 * fake one (services/__checks__/meeting-assistant-ai.check.ts).
 */

/** Characters of the live transcript sent; a long meeting keeps its most recent part. */
const LIVE_BUDGET = 40_000;
const PAST_MOMENTS = 15;

const schema: JsonSchema = {
  type: 'object', additionalProperties: false, required: ['answer', 'lines', 'past'],
  properties: {
    answer: { type: 'string', description: 'A short answer in plain spoken words, or that the meeting does not say' },
    lines: { type: 'array', items: { type: 'integer', description: 'A line number of this meeting the answer used' } },
    past: { type: 'array', items: { type: 'string', description: 'A past moment id the answer used, e.g. m2' } },
  },
};

const SYSTEM = 'You are the assistant inside a live meeting. Answer the question asked by one participant using only the transcript of this meeting '
  + 'so far and the moments from their past meetings given. Never invent names, numbers, dates or tasks. If the transcript does not say, say so plainly. '
  + 'Keep it short, like a person answering out loud. Cite the line numbers and past moment ids you used.';

export interface LiveAsk {
  question: string;
  /** The lines the question is about (already narrowed to a window or a speaker when it asked for one). */
  lines: ReadonlyArray<NoteLine>;
  /** "the last 10 minutes" in words, or "so far". */
  span: string;
  past: ReadonlyArray<AskMoment>;
}

/** The numbered transcript (the most recent part when it is long) and the index of the first line sent. */
export function liveBody(lines: ReadonlyArray<NoteLine>): { body: string; first: number } {
  let first = lines.length;
  let size = 0;
  while (first > 0) {
    const l = lines[first - 1];
    const next = size + l.text.length + l.name.length + 16;
    if (next > LIVE_BUDGET) break;
    size = next;
    first--;
  }
  const body = lines.slice(first).map((l, k) => `[${first + k}] ${clockOf(l.startMs)} ${l.name}: ${l.text}`).join('\n');
  return { body, first };
}

export function livePrompt(a: LiveAsk): string {
  const { body, first } = liveBody(a.lines);
  const cut = first > 0 ? '[earlier lines left out]\n' : '';
  const past = a.past.slice(0, PAST_MOMENTS)
    .map((x) => `<moment id="${x.ref}" meeting="${x.meeting.replace(/"/g, "'")}" date="${x.when.toISOString().slice(0, 10)}">${x.speaker}: ${x.text}</moment>`)
    .join('\n');
  return `<transcript span="${a.span}">\n${cut}${body || '(nothing said yet)'}\n</transcript>\n`
    + `${past ? `<past_meetings>\n${past}\n</past_meetings>\n` : ''}\nQuestion: ${a.question}`;
}

export interface LiveAnswer { answer: string; items: AnswerItem[]; past: AskMoment[] }

/** The model's answer with its cited lines and past moments mapped back; refuses ones that were not sent. */
export async function answerLiveAi(llm: LlmClient, userId: string, a: LiveAsk): Promise<LiveAnswer> {
  const { first } = liveBody(a.lines);
  const sentPast = a.past.slice(0, PAST_MOMENTS);
  const byRef = new Map(sentPast.map((x) => [x.ref, x]));
  const { value } = await llm.generateJson<{ answer: string; lines: number[]; past: string[] }>({
    userId, feature: 'meeting-assistant', tier: 'cheap', system: SYSTEM, user: livePrompt(a), schema, maxTokens: 900, effort: 'low',
    check: (v) => (v.lines.every((n) => n >= first && n < a.lines.length) && v.past.every((r) => byRef.has(r)) ? null : 'Use only the line numbers and moment ids given.'),
  });
  const items = [...new Set(value.lines)].sort((x, y) => x - y).slice(0, 10).map((n) => {
    const l = a.lines[n];
    return { text: l.text, lineId: l.id, startMs: l.startMs, speaker: l.name };
  });
  const past = [...new Set(value.past)].map((r) => byRef.get(r)).filter((x): x is AskMoment => Boolean(x));
  return { answer: value.answer, items, past };
}
