import { summarise, sentencesOf, writeNotes, type NoteLine, type NotePerson } from './meetingNotes';
import { fold, lineScore, queryTerms } from './meetingSearch';
import { clockOf } from './meetingNotesText';

/**
 * The meeting assistant's rules (tracker mtg-live-assistant): what a question
 * asks for, which part of the live transcript it is about, who may ask, and
 * the answer Cue gives without a language model (keyword search over the live
 * transcript, action items so far by the notes rules, key lines for a
 * summary). services/meetingAssistant.ts adds the AI answer when a key is set.
 * Pure: utils/__checks__/meeting-assistant.check.ts.
 */

export type AssistantWho = 'host' | 'everyone';
export interface AssistantSettings { enabled: boolean; who: AssistantWho }
export const DEFAULT_ASSISTANT: AssistantSettings = { enabled: true, who: 'everyone' };

export type AskIntent = 'actions' | 'summary' | 'search';
export interface ParsedAsk {
  intent: AskIntent;
  /** "the last 10 minutes": only lines from that long before now. */
  windowMs?: number;
  /** "what did Sam say": only that person's lines. */
  speaker?: NotePerson;
}

/** One line the answer points at, with its time from the start of the meeting. */
export interface AnswerItem { text: string; lineId?: string; startMs?: number; speaker?: string; owner?: string; due?: string }
export interface RulesAnswer { intent: AskIntent; text: string; items: AnswerItem[] }

export const ASK_LIMITS = { question: 300, answer: 4000, items: 20, voiceSec: 20 } as const;

const ACTIONS_RX = /\b(action items?|to-?dos?|next steps?|follow[- ]ups?|tasks?|who is doing what|assigned|owes?)\b/i;
const SUMMARY_RX = /\b(summar(y|ise|ize|ised|ized)|recap|catch me up|what (happened|did i miss|have we covered|was discussed)|tl;?dr|gist|overview)\b/i;
const WINDOW_RX = /\b(?:last|past|previous)\s+(\d{1,3}|a few|few|couple of|a couple of)?\s*(min(?:ute)?s?|hours?|hrs?)\b/i;
const SAID_RX = /\bwhat (?:did|has|have)\s+([a-z][\w'-]*)(?:\s+[a-z][\w'-]*)?\s+(?:say|said|mention|think|thought|suggest|propose)/i;

const WORD_NUM: Record<string, number> = { 'a few': 3, few: 3, 'couple of': 2, 'a couple of': 2 };
const MAX_WINDOW_MS = 6 * 3600_000;

/** "the last 10 minutes" / "past hour" as milliseconds, or undefined. */
export function windowOf(q: string): number | undefined {
  const m = q.match(WINDOW_RX);
  if (!m) return undefined;
  const raw = (m[1] ?? '').toLowerCase();
  const n = raw ? (WORD_NUM[raw] ?? Number(raw)) : 1;
  if (!Number.isFinite(n) || n <= 0) return undefined;
  const unit = /^h/i.test(m[2]) ? 3600_000 : 60_000;
  return Math.min(n * unit, MAX_WINDOW_MS);
}

const firstName = (name: string): string => name.trim().split(/\s+/)[0]?.toLowerCase() ?? '';

/** The participant a question asks about ("what did Sam say about pricing"), matched to the meeting's people. */
export function speakerOf(q: string, people: ReadonlyArray<NotePerson>): NotePerson | undefined {
  const m = q.match(SAID_RX);
  if (!m) return undefined;
  const asked = m[1].toLowerCase();
  if (['you', 'we', 'they', 'i', 'he', 'she', 'everyone', 'anyone', 'people'].includes(asked)) return undefined;
  return people.find((p) => firstName(p.name) === asked) ?? people.find((p) => p.name.toLowerCase().startsWith(asked));
}

export function parseAsk(q: string, people: ReadonlyArray<NotePerson>): ParsedAsk {
  const windowMs = windowOf(q);
  const speaker = speakerOf(q, people);
  const intent: AskIntent = ACTIONS_RX.test(q) ? 'actions' : SUMMARY_RX.test(q) ? 'summary' : 'search';
  return { intent, ...(windowMs ? { windowMs } : {}), ...(speaker ? { speaker } : {}) };
}

/** The lines a question is about: the window before `nowMs`, and the person asked about. */
export function linesFor<L extends NoteLine>(lines: ReadonlyArray<L>, ask: ParsedAsk, nowMs: number): L[] {
  return lines.filter((l) => (!ask.windowMs || l.startMs >= nowMs - ask.windowMs) && (!ask.speaker || l.userId === ask.speaker.userId));
}

/** The question without the parts that only pick lines ("what did Sam say about", "in the last 10 minutes"). */
export function searchWords(q: string): string {
  return q.replace(WINDOW_RX, ' ').replace(SAID_RX, ' ').replace(/\b(about|regarding|on|in|the|so far)\b/gi, ' ').replace(/\s+/g, ' ').trim();
}

const itemOf = (l: NoteLine): AnswerItem => ({ text: l.text, lineId: l.id, startMs: l.startMs, speaker: l.name });

export const spanOf = (ask: ParsedAsk): string => {
  if (!ask.windowMs) return 'so far';
  const min = Math.round(ask.windowMs / 60_000);
  return min >= 60 && min % 60 === 0 ? `in the last ${min / 60 === 1 ? 'hour' : `${min / 60} hours`}` : `in the last ${min} minute${min === 1 ? '' : 's'}`;
};

function actionsAnswer(lines: ReadonlyArray<NoteLine>, people: ReadonlyArray<NotePerson>, start: Date, ask: ParsedAsk): RulesAnswer {
  const actions = writeNotes(lines, people, start).actions.slice(0, ASK_LIMITS.items);
  const items = actions.map((a) => ({ text: a.text, lineId: a.lineId, startMs: a.startMs, owner: a.owner, due: a.due }));
  const text = items.length ? `${items.length} action item${items.length === 1 ? '' : 's'} ${spanOf(ask)}.` : `No action items heard ${spanOf(ask)}.`;
  return { intent: 'actions', text, items };
}

function summaryAnswer(lines: ReadonlyArray<NoteLine>, ask: ParsedAsk): RulesAnswer {
  if (!lines.length) return { intent: 'summary', text: `Nothing was said ${spanOf(ask)}.`, items: [] };
  const sentences = sentencesOf(lines);
  const picked = summarise(sentences, 4);
  const said = picked.toLowerCase();
  const items = lines
    .filter((l) => sentencesOf([l]).some((x) => x.text.length > 12 && said.includes(x.text.toLowerCase().slice(-30))))
    .slice(0, 4)
    .map(itemOf);
  return { intent: 'summary', text: picked ? `Key lines ${spanOf(ask)}: ${picked}` : `Too little was said ${spanOf(ask)} to pick key lines.`, items };
}

/** Live lines that match the question's words, best first, then put back in the order they were said. */
export function matchLines(lines: ReadonlyArray<NoteLine>, q: string, max = 8): NoteLine[] {
  const terms = queryTerms(q);
  if (!terms.length) return [];
  const phrase = fold(q.trim()).replace(/\s+/g, ' ');
  const need = terms.length > 2 ? 0.6 : Math.min(1, 0.5 + 0.5 / terms.length) - 1e-9;
  return lines
    .map((l, i) => ({ l, i, score: lineScore(l.text, l.name, terms, phrase) }))
    .filter((x) => x.score >= need)
    .sort((a, b) => b.score - a.score || b.i - a.i)
    .slice(0, max)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.l);
}

function searchAnswer(lines: ReadonlyArray<NoteLine>, q: string, ask: ParsedAsk): RulesAnswer {
  const words = searchWords(q);
  if (ask.speaker && !queryTerms(words).length) {
    const recent = lines.slice(-5).map(itemOf);
    return { intent: 'search', text: recent.length ? `What ${ask.speaker.name} said ${spanOf(ask)}, latest last.` : `${ask.speaker.name} has not been transcribed ${spanOf(ask)}.`, items: recent };
  }
  const items = matchLines(lines, words || q).map(itemOf);
  const who = ask.speaker ? ` from ${ask.speaker.name}` : '';
  return { intent: 'search', text: items.length ? `Lines${who} that match, ${spanOf(ask)}.` : `Nothing${who} in this meeting matches, ${spanOf(ask)}.`, items };
}

/** The answer without a language model, from the live transcript only. */
export function rulesAnswer(
  q: string,
  m: { lines: ReadonlyArray<NoteLine>; people: ReadonlyArray<NotePerson>; startedAt: Date },
  nowMs: number,
): RulesAnswer {
  const ask = parseAsk(q, m.people);
  const lines = linesFor(m.lines, ask, nowMs);
  if (ask.intent === 'actions') return actionsAnswer(lines, m.people, m.startedAt, ask);
  if (ask.intent === 'summary') return summaryAnswer(lines, ask);
  return searchAnswer(lines, q, ask);
}

/** Whether this person may ask: only while it is on; the host and producers then always; others when signed in and the host lets everyone ask. */
export function mayAsk(s: AssistantSettings, role: 'host' | 'producer' | 'guest', signedIn: boolean): boolean {
  if (!s.enabled) return false;
  if (role === 'host' || role === 'producer') return true;
  return signedIn && s.who === 'everyone';
}

/** Settings from a request body; null when nothing valid was sent. */
export function readSettings(body: unknown, cur: AssistantSettings): AssistantSettings | null {
  const b = (typeof body === 'object' && body !== null ? body : {}) as { enabled?: unknown; who?: unknown };
  const enabled = typeof b.enabled === 'boolean' ? b.enabled : undefined;
  const who = b.who === 'host' || b.who === 'everyone' ? b.who : undefined;
  if (enabled === undefined && who === undefined) return null;
  return { enabled: enabled ?? cur.enabled, who: who ?? cur.who };
}

/** The question, trimmed and bounded; null when empty or too long. */
export function readQuestion(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const q = v.replace(/\s+/g, ' ').trim();
  return q && q.length <= ASK_LIMITS.question ? q : null;
}

/** What "Share to chat" posts: the question, the answer, and up to five cited lines with their time. */
export function shareText(a: { question: string; text: string; items: ReadonlyArray<AnswerItem> }): string {
  const cited = a.items.slice(0, 5).map((i) => {
    const at = typeof i.startMs === 'number' ? `${clockOf(i.startMs)} ` : '';
    const who = i.owner ? ` (${i.owner})` : i.speaker ? ` (${i.speaker})` : '';
    return `- ${at}${i.text}${who}`;
  });
  return [`Assistant, asked: ${a.question}`, a.text, ...cited].join('\n').slice(0, ASK_LIMITS.answer);
}
