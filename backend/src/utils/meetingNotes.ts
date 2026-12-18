/**
 * Meeting notes read from the transcript by rules, so the meeting page is
 * useful before any AI key is set (services/meetingNotesAi.ts writes the same
 * shape with a language model). Pure: utils/__checks__/meeting-notes.check.ts
 * runs it with nothing started.
 *
 * - Action items: sentences that commit someone ("I'll", "I will", "can you",
 *   "action item", "needs to ... by Friday"). The owner is the speaker for
 *   "I'll", the person named for "Sam, can you" / "Sam will", matched to the
 *   meeting's participants; never a name that was not in the meeting.
 * - Due dates: weekdays, tomorrow, end of day/week/month, next week, and
 *   "March 3" / "3 March", resolved from the meeting's own date.
 * - Decisions: "we decided", "we agreed", "let's go with", ...
 * - Summary: the few sentences that carry the meeting's most repeated words.
 */

export interface NoteLine { id: string; userId: string; name: string; startMs: number; text: string; /** The breakout room it was said in; unset = the main room. */ room?: string }
export interface NotePerson { userId: string; name: string }
export interface NoteItem { id: string; text: string; lineId?: string; startMs?: number; room?: string }
export interface ActionItem extends NoteItem { owner?: string; ownerUserId?: string; due?: string; dueText?: string; done: boolean }
export interface WrittenNotes { summary: string; decisions: NoteItem[]; actions: ActionItem[] }

interface Sentence { line: NoteLine; text: string; k: number }

const MAX_ACTIONS = 40;
const MAX_DECISIONS = 20;
const SUMMARY_SENTENCES = 3;

const SELF_COMMIT = /\b(i'll|i will|i'm going to|i am going to|i can take|i'll take|let me|i'm on it|i will take)\b/i;
const ASK_OTHER = /\b(can you|could you|would you|will you|please)\b/i;
const NAMED_WILL = (first: string) => new RegExp(`\\b${escape(first)}\\b,?\\s+(will|is going to|can|should|needs to|to)\\b`, 'i');
const MARKED = /\b(action items?|to-?do|follow[- ]up|next steps?|take-?away)\b/i;
const OBLIGATION = /\b(need to|needs to|have to|has to|must|should)\b/i;
const DECISION = /\b(we decided|we've decided|we have decided|decided to|the decision is|decision:|we agreed|we've agreed|agreed to|agreed that|let's go with|we'll go with|we're going with|we are going with|settled on|final call|we're going to go with|approved)\b/i;
const FILLER_START = /^(so|okay|ok|alright|right|um|uh|and|well|yeah|yes)[,.\s]+/i;

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

const STOP = new Set(('a an the and or but if so to of in on at for with from by about as is are was were be been being it its this that these those '
  + 'i you he she we they me him her us them my your our their mine yours what which who whom whose when where why how all any both each few more most '
  + 'other some such no nor not only own same than too very can will just don should now do does did done have has had having would could '
  + 'there here then also okay ok yeah yes um uh like really think know going get got make go one thing things lot kind sort well right '
  + "i'm i'll we'll it's that's don't let's we're you're can't gonna want need say said").split(/\s+/));

function escape(s: string): string { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

const iso = (d: Date): string => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + n));

/** The next given weekday after the meeting's day (the same weekday means next week). */
function nextWeekday(from: Date, day: number): Date {
  const diff = (day - from.getUTCDay() + 7) % 7 || 7;
  return addDays(from, diff);
}

function monthDate(from: Date, month: number, day: number): Date | null {
  if (day < 1 || day > 31) return null;
  let d = new Date(Date.UTC(from.getUTCFullYear(), month, day));
  if (d.getUTCMonth() !== month) return null;
  if (d.getTime() < addDays(from, -1).getTime()) d = new Date(Date.UTC(from.getUTCFullYear() + 1, month, day));
  return d;
}

const MONTH_RX = MONTHS.map((m) => `${m.slice(0, 3)}(?:${m.slice(3)})?`).join('|');
const DATE_RULES: Array<{ rx: RegExp; at: (m: RegExpMatchArray, from: Date) => Date | null }> = [
  { rx: /\b(today|end of (?:the )?day|eod|tonight)\b/i, at: (_m, f) => addDays(f, 0) },
  { rx: /\btomorrow\b/i, at: (_m, f) => addDays(f, 1) },
  { rx: /\b(end of (?:the )?week|eow|this week)\b/i, at: (_m, f) => (f.getUTCDay() === 5 ? addDays(f, 0) : nextWeekday(f, 5)) },
  { rx: /\bnext week\b/i, at: (_m, f) => nextWeekday(f, 1) },
  { rx: /\b(end of (?:the )?month|eom)\b/i, at: (_m, f) => new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth() + 1, 0)) },
  { rx: new RegExp(`\\b(${MONTH_RX})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'i'), at: (m, f) => monthDate(f, monthIndex(m[1]), Number(m[2])) },
  { rx: new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_RX})\\b`, 'i'), at: (m, f) => monthDate(f, monthIndex(m[2]), Number(m[1])) },
  { rx: /\b(?:next\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i, at: (m, f) => nextWeekday(f, WEEKDAYS.indexOf(m[1].toLowerCase())) },
];

function monthIndex(word: string): number {
  const w = word.toLowerCase().slice(0, 3);
  return MONTHS.findIndex((m) => m.startsWith(w));
}

/** A due date said in the sentence, as yyyy-mm-dd from the meeting's date, with the words that gave it. */
export function dueDateIn(text: string, meetingStart: Date): { due: string; dueText: string } | null {
  for (const rule of DATE_RULES) {
    const m = text.match(rule.rx);
    if (!m) continue;
    const at = rule.at(m, meetingStart);
    if (!at) continue;
    const by = text.slice(Math.max(0, (m.index ?? 0) - 3), m.index ?? 0).toLowerCase().endsWith('by ') ? 'by ' : '';
    return { due: iso(at), dueText: `${by}${m[0]}`.trim() };
  }
  return null;
}

/** Splits each line into sentences, keeping the line for its time and speaker. */
export function sentencesOf(lines: ReadonlyArray<NoteLine>): Sentence[] {
  const out: Sentence[] = [];
  for (const line of lines) {
    const parts = line.text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
    parts.forEach((text, k) => out.push({ line, text, k }));
  }
  return out;
}

const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? '';

/** The participant a sentence names (first or full name, whole word), other than the speaker. */
export function namedPerson(text: string, people: ReadonlyArray<NotePerson>, speakerId?: string): NotePerson | null {
  for (const p of people) {
    if (p.userId === speakerId) continue;
    const first = firstName(p.name);
    if (first.length < 2 || /^(guest|host)$/i.test(first)) continue;
    if (new RegExp(`\\b${escape(first)}\\b`, 'i').test(text)) return p;
  }
  return null;
}

function tidy(text: string): string {
  let t = text.trim();
  for (let i = 0; i < 3 && FILLER_START.test(t); i++) t = t.replace(FILLER_START, '');
  t = t.replace(/^(action items?|to-?do|next steps?)\s*[:,-]?\s*/i, '');
  return t ? t[0].toUpperCase() + t.slice(1) : t;
}

interface Owner { owner?: string; ownerUserId?: string }

/** Who an action sentence commits, or null when it does not commit anyone. */
export function actionOwner(s: { text: string; speaker: NotePerson }, people: ReadonlyArray<NotePerson>): Owner | null {
  const { text, speaker } = s;
  const named = namedPerson(text, people, speaker.userId);
  if (named && NAMED_WILL(firstName(named.name)).test(text)) return { owner: named.name, ownerUserId: named.userId };
  if (ASK_OTHER.test(text) && /\?|please/i.test(text)) return named ? { owner: named.name, ownerUserId: named.userId } : {};
  if (SELF_COMMIT.test(text)) return { owner: speaker.name, ownerUserId: speaker.userId };
  if (MARKED.test(text)) return named ? { owner: named.name, ownerUserId: named.userId } : { owner: speaker.name, ownerUserId: speaker.userId };
  return null;
}

const looseKey = (t: string): string => t.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();

function findActions(sentences: Sentence[], people: ReadonlyArray<NotePerson>, start: Date): ActionItem[] {
  const out: ActionItem[] = [];
  const seen = new Set<string>();
  for (const s of sentences) {
    if (out.length >= MAX_ACTIONS) break;
    const speaker = { userId: s.line.userId, name: s.line.name };
    const due = dueDateIn(s.text, start);
    let who = actionOwner({ text: s.text, speaker }, people);
    if (!who && due && OBLIGATION.test(s.text)) who = namedPerson(s.text, people, speaker.userId) ? actionOwner({ text: `action item ${s.text}`, speaker }, people) : {};
    if (!who) continue;
    const text = tidy(s.text);
    if (text.split(/\s+/).length < 3 || seen.has(looseKey(text))) continue;
    seen.add(looseKey(text));
    out.push({ id: `a-${s.line.id}-${s.k}`, text, lineId: s.line.id, startMs: s.line.startMs, ...who, ...(due ?? {}), done: false });
  }
  return out;
}

function findDecisions(sentences: Sentence[]): NoteItem[] {
  const out: NoteItem[] = [];
  const seen = new Set<string>();
  for (const s of sentences) {
    if (out.length >= MAX_DECISIONS) break;
    if (!DECISION.test(s.text)) continue;
    const text = tidy(s.text);
    if (text.split(/\s+/).length < 3 || seen.has(looseKey(text))) continue;
    seen.add(looseKey(text));
    out.push({ id: `d-${s.line.id}-${s.k}`, text, lineId: s.line.id, startMs: s.line.startMs });
  }
  return out;
}

const words = (t: string): string[] => t.toLowerCase().match(/[a-z][a-z'-]+/g) ?? [];

/** The sentences that carry the meeting's most repeated content words, in the order they were said. */
export function summarise(sentences: ReadonlyArray<Sentence>, n = SUMMARY_SENTENCES): string {
  const freq = new Map<string, number>();
  for (const s of sentences) for (const w of words(s.text)) if (!STOP.has(w) && w.length > 2) freq.set(w, (freq.get(w) ?? 0) + 1);
  const scored = sentences
    .map((s, i) => {
      const ws = words(s.text);
      if (ws.length < 6) return { i, score: -1 };
      const content = ws.filter((w) => !STOP.has(w) && w.length > 2);
      const score = content.reduce((a, w) => a + (freq.get(w) ?? 0), 0) / Math.sqrt(ws.length);
      return { i, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, n)
    .sort((a, b) => a.i - b.i);
  return scored.map((x) => tidy(sentences[x.i].text)).join(' ');
}

/** Summary, decisions and action items from the transcript, by rules. */
export function writeNotes(lines: ReadonlyArray<NoteLine>, people: ReadonlyArray<NotePerson>, meetingStart: Date): WrittenNotes {
  const sentences = sentencesOf(lines);
  const everyone = [...people];
  for (const l of lines) if (!everyone.some((p) => p.userId === l.userId)) everyone.push({ userId: l.userId, name: l.name });
  return { summary: summarise(sentences), decisions: findDecisions(sentences), actions: findActions(sentences, everyone, meetingStart) };
}

/** Keeps the ticks people made when the notes are written again: same id, or the same words. */
export function keepDone(next: ActionItem[], prev: ReadonlyArray<ActionItem> | undefined): ActionItem[] {
  if (!prev?.length) return next;
  const done = new Set(prev.filter((a) => a.done).flatMap((a) => [a.id, looseKey(a.text)]));
  return next.map((a) => (done.has(a.id) || done.has(looseKey(a.text)) ? { ...a, done: true } : a));
}
