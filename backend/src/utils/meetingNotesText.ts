import type { ActionItem, NoteItem, NotePerson, WrittenNotes } from './meetingNotes';

/**
 * Small helpers around meeting notes: the meeting clock, and the check of
 * notes a person edited (PUT /api/meetings/:id/notes) so only plain strings of
 * bounded size, known owners and real dates are stored. Pure:
 * utils/__checks__/meeting-notes.check.ts.
 */

export function clockOf(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

export const NOTE_LIMITS = { summary: 4000, item: 500, items: 60, id: 80 } as const;

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : null);
const str = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
const ID_RX = /^[A-Za-z0-9_-]+$/;

export function isIsoDay(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

function item(v: unknown): NoteItem | string {
  const o = rec(v);
  if (!o) return 'Each item must be an object';
  const id = str(o.id, NOTE_LIMITS.id);
  const text = str(o.text, NOTE_LIMITS.item);
  if (!id || !ID_RX.test(id)) return 'Each item needs an id';
  if (!text) return 'An item cannot be empty';
  const lineId = str(o.lineId, NOTE_LIMITS.id);
  const startMs = num(o.startMs);
  return { id, text, ...(lineId ? { lineId } : {}), ...(startMs !== undefined ? { startMs } : {}) };
}

function action(v: unknown, people: ReadonlyArray<NotePerson>): ActionItem | string {
  const base = item(v);
  if (typeof base === 'string') return base;
  const o = rec(v) as Record<string, unknown>;
  const ownerUserId = str(o.ownerUserId, NOTE_LIMITS.id);
  const ownerText = str(o.owner, 120);
  const person = ownerUserId ? people.find((p) => p.userId === ownerUserId) : undefined;
  if (ownerUserId && !person) return 'The owner must be someone in the meeting';
  const due = str(o.due, 10);
  if (due && !isIsoDay(due)) return 'Due dates look like 2026-12-04';
  const dueText = str(o.dueText, 60);
  return {
    ...base, done: o.done === true,
    ...(person ? { owner: person.name, ownerUserId: person.userId } : ownerText ? { owner: ownerText } : {}),
    ...(due ? { due, ...(dueText ? { dueText } : {}) } : {}),
  };
}

function list<T>(v: unknown, one: (x: unknown) => T | string): T[] | string {
  if (!Array.isArray(v)) return 'Lists must be arrays';
  if (v.length > NOTE_LIMITS.items) return `At most ${NOTE_LIMITS.items} items`;
  const out: T[] = [];
  const ids = new Set<string>();
  for (const x of v) {
    const r = one(x);
    if (typeof r === 'string') return r;
    const id = (r as unknown as { id: string }).id;
    if (ids.has(id)) return 'Item ids must be different';
    ids.add(id);
    out.push(r);
  }
  return out;
}

/** The edited notes, or a message saying what is wrong. */
export function checkEditedNotes(body: unknown, people: ReadonlyArray<NotePerson>): WrittenNotes | string {
  const o = rec(body);
  if (!o) return 'Send the notes as an object';
  const summary = typeof o.summary === 'string' ? o.summary.slice(0, NOTE_LIMITS.summary) : null;
  if (summary === null) return 'summary must be text';
  const decisions = list(o.decisions, item);
  if (typeof decisions === 'string') return decisions;
  const actions = list(o.actions, (x) => action(x, people));
  if (typeof actions === 'string') return actions;
  return { summary, decisions, actions };
}
