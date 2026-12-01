import crypto from 'crypto';
import { sentencesOf, type ActionItem, type NoteItem, type NoteLine, type NotePerson } from './meetingNotes';

/**
 * What Cue remembers from one meeting for one person (tracker mtg-memory), by
 * rules so it works with no AI key (services/meetingMemoryAi.ts adds facts
 * with the language model). Pure: utils/__checks__/meeting-memory.check.ts
 * runs it with nothing started.
 *
 * - From the meeting's notes (utils/meetingNotes.ts or as the host edited
 *   them): the gist (key `s`), each decision (`d:<id>`) and each action item
 *   with its owner, date and tick (`a:<id>`), about the meeting's other people.
 * - Facts people said about themselves (`r:<hash>`): being away, what they
 *   are working on, what they prefer. Quoted, about the speaker only.
 * - A series: meetings with the same name once dates and numbers are dropped,
 *   in the same show (seriesKey).
 */

export type ItemKind = 'summary' | 'decision' | 'commitment' | 'person';
export interface MemoryPerson { userId?: string; name: string }

export interface MemoryItem {
  key: string;
  kind: ItemKind;
  text: string;
  about: MemoryPerson[];
  lineId?: string;
  startMs?: number;
  owner?: string;
  ownerUserId?: string;
  due?: string;
  done?: boolean;
  source: 'auto' | 'ai';
}

export interface MemoryNotes { summary: string; decisions: ReadonlyArray<NoteItem>; actions: ReadonlyArray<ActionItem> }

export const MEMORY_MAX_TEXT = 600;
const MAX_FACTS = 12;

const clip = (t: string): string => (t.length > MEMORY_MAX_TEXT ? `${t.slice(0, MEMORY_MAX_TEXT - 1).trimEnd()}…` : t);
export const hashKey = (t: string): string => crypto.createHash('sha256').update(t.toLowerCase().replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 16);

/** "Weekly sync #12 (Nov 20)" and "Weekly sync 13" are one series; a show keeps its series apart from another show's. */
export function seriesKey(name: string, projectId?: unknown): string {
  const norm = name.toLowerCase()
    .replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\b/g, ' ')
    .replace(/\b(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*\b/g, ' ')
    .replace(/[#()[\]\-–—:,./]/g, ' ')
    .replace(/\b\d+(st|nd|rd|th)?\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `${projectId ? String(projectId) : '-'}|${norm || 'meeting'}`.slice(0, 240);
}

const FACT_RULES: RegExp[] = [
  /\b(i'm|i am|i'll be|i will be)\s+(out|away|off|travell?ing|on (leave|vacation|holiday|pto|parental leave))\b/i,
  /\b(i prefer|i'd prefer|i would prefer|i'd rather|i would rather)\b/i,
  /\b(i'm|i am) (working on|focused on|focusing on|leading|in charge of|responsible for|the owner of)\b/i,
];

/** Facts people said about themselves, quoted and attributed to the speaker. */
export function factsOf(lines: ReadonlyArray<NoteLine>): MemoryItem[] {
  const out: MemoryItem[] = [];
  const seen = new Set<string>();
  for (const s of sentencesOf(lines)) {
    if (out.length >= MAX_FACTS) break;
    const said = s.text.replace(/^(so|okay|ok|and|well|yeah|um|uh)[,\s]+/i, '').trim();
    if (said.length < 12 || said.length > 220 || !FACT_RULES.some((rx) => rx.test(said))) continue;
    const text = clip(`${s.line.name} said: "${said}"`);
    const key = `r:${hashKey(`${s.line.userId}:${said}`)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, kind: 'person', text, about: [{ userId: s.line.userId, name: s.line.name }], lineId: s.line.id, startMs: s.line.startMs, source: 'auto' });
  }
  return out;
}

/** The meeting's people other than the person whose memory this is. */
export function othersOf(people: ReadonlyArray<NotePerson>, ownerId: string): MemoryPerson[] {
  const out: MemoryPerson[] = [];
  for (const p of people) {
    if (p.userId !== ownerId && !out.some((o) => o.userId === p.userId)) out.push({ userId: p.userId, name: p.name });
  }
  return out;
}

/** What the person keeps from the meeting's notes, about the other people in it. */
export function itemsFromNotes(notes: MemoryNotes, people: ReadonlyArray<NotePerson>, ownerId: string): MemoryItem[] {
  const about = othersOf(people, ownerId);
  const out: MemoryItem[] = [];
  if (notes.summary.trim()) out.push({ key: 's', kind: 'summary', text: clip(notes.summary.trim()), about, source: 'auto' });
  for (const d of notes.decisions) {
    if (d.text.trim()) out.push({ key: `d:${d.id}`, kind: 'decision', text: clip(d.text.trim()), about, lineId: d.lineId, startMs: d.startMs, source: 'auto' });
  }
  for (const a of notes.actions) {
    if (!a.text.trim()) continue;
    out.push({
      key: `a:${a.id}`, kind: 'commitment', text: clip(a.text.trim()), about, lineId: a.lineId, startMs: a.startMs,
      owner: a.owner, ownerUserId: a.ownerUserId, due: a.due, done: a.done, source: 'auto',
    });
  }
  return out;
}

/** Facts about the owner themselves are left out: memory is about the people you meet. */
export function itemsFor(ownerId: string, notes: MemoryNotes, people: ReadonlyArray<NotePerson>, facts: ReadonlyArray<MemoryItem>): MemoryItem[] {
  return [...itemsFromNotes(notes, people, ownerId), ...facts.filter((f) => !f.about.every((p) => p.userId === ownerId))];
}

/** Which rebuild a key belongs to: the notes, the rules' facts, or the language model's facts. */
export type Family = 'notes' | 'rules' | 'ai';
export function familyOf(key: string | undefined): Family | null {
  if (!key) return null;
  if (key === 's' || key.startsWith('d:') || key.startsWith('a:')) return 'notes';
  if (key.startsWith('r:')) return 'rules';
  if (key.startsWith('x:')) return 'ai';
  return null;
}

export interface StoredRow { id: string; key?: string; source: string; forgotten: boolean }
export interface MergePlan {
  /** Write in full (new, or still as Cue wrote it). */
  write: MemoryItem[];
  /** Edited by the owner: keep their words, follow only the tick and the date. */
  status: Array<{ id: string; item: MemoryItem }>;
  remove: string[];
}

/**
 * How a rebuild of some families lands on what is stored: forgotten keys stay
 * forgotten, edited rows keep their words, rows Cue wrote that are no longer
 * in the meeting go. Families not rebuilt are left alone.
 */
export function mergePlan(stored: ReadonlyArray<StoredRow>, items: ReadonlyArray<MemoryItem>, families: ReadonlyArray<Family>): MergePlan {
  const byKey = new Map(stored.filter((r) => r.key).map((r) => [r.key as string, r]));
  const plan: MergePlan = { write: [], status: [], remove: [] };
  const keys = new Set<string>();
  for (const item of items) {
    const fam = familyOf(item.key);
    if (!fam || !families.includes(fam) || keys.has(item.key)) continue;
    keys.add(item.key);
    const ex = byKey.get(item.key);
    if (ex?.forgotten) continue;
    if (ex && ex.source === 'edited') plan.status.push({ id: ex.id, item });
    else plan.write.push(item);
  }
  for (const r of stored) {
    const fam = familyOf(r.key);
    if (!fam || !families.includes(fam) || keys.has(r.key as string)) continue;
    if (r.source !== 'edited' || r.forgotten) plan.remove.push(r.id);
  }
  return plan;
}

/** A note the owner writes by hand: the people of their memory it names (first name, whole word). */
export function namedIn(text: string, known: ReadonlyArray<MemoryPerson>): MemoryPerson[] {
  const out: MemoryPerson[] = [];
  for (const p of known) {
    const first = p.name.trim().split(/\s+/)[0] ?? '';
    if (first.length < 2 || /^(guest|host)$/i.test(first)) continue;
    const rx = new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (rx.test(text) && !out.some((o) => o.userId === p.userId)) out.push(p);
  }
  return out.slice(0, 10);
}

/** An edit or a new note from the owner: trimmed text of 1 to 600 characters, or the reason it is refused. */
export function readMemoryText(v: unknown): string | { error: string } {
  if (typeof v !== 'string' || !v.trim()) return { error: 'Write what to remember' };
  const t = v.trim();
  return t.length > MEMORY_MAX_TEXT ? { error: `Keep it under ${MEMORY_MAX_TEXT} characters` } : t;
}
