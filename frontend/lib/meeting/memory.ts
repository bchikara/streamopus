/**
 * Meeting memory as the Library and the meeting room show it (backend
 * controllers/meetingMemoryController.ts, tracker mtg-memory). Pure, so
 * lib/meeting/__checks__/memory-view.check.mjs runs it with Node alone.
 */

export type MemoryKind = 'summary' | 'decision' | 'commitment' | 'person' | 'note';
export type MemorySource = 'auto' | 'ai' | 'edited' | 'manual';
export interface MemoryPerson { userId?: string; name: string }

export interface MemoryItem {
  id: string; kind: MemoryKind; text: string; about: MemoryPerson[]; source: MemorySource;
  meetingId?: string; meetingName?: string; meetingAt?: string; lineId?: string; startMs?: number;
  owner?: string; ownerUserId?: string; due?: string; done?: boolean; updatedAt: string;
}

export interface BriefItem { id: string; text: string; meetingId?: string; lineId?: string; startMs?: number; owner?: string; due?: string }
export interface BriefMeeting { meetingId: string; meetingName: string; meetingAt: string; summary: string; decisions: BriefItem[] }
export interface PersonBrief { userId: string; name: string; last: BriefMeeting | null; theyOwe: BriefItem[]; youOwe: BriefItem[]; facts: BriefItem[] }
export interface Brief { people: PersonBrief[]; series: { last: BriefMeeting; open: BriefItem[] } | null }

/** The Memory view's filters (ChatGPT's single list, cut the way Fathom and Granola cut meeting output). */
export type MemoryFilter = 'open' | 'decisions' | 'people' | 'all';
export const MEMORY_FILTERS: ReadonlyArray<{ id: MemoryFilter; label: string }> = [
  { id: 'open', label: 'Open items' },
  { id: 'decisions', label: 'Decisions' },
  { id: 'people', label: 'People' },
  { id: 'all', label: 'Everything' },
];

export const MEMORY_TEXT_MAX = 600;

const KIND_LABEL: Record<MemoryKind, string> = { summary: 'Gist', decision: 'Decision', commitment: 'Action item', person: 'About someone', note: 'Your note' };
export const kindLabel = (k: MemoryKind): string => KIND_LABEL[k];

const matches = (i: MemoryItem, needle: string): boolean => {
  if (!needle) return true;
  const hay = `${i.text} ${i.meetingName ?? ''} ${i.owner ?? ''} ${i.about.map((p) => p.name).join(' ')}`.toLowerCase();
  return hay.includes(needle);
};

/** The rows one filter shows, newest first as the server sent them. */
export function filterMemory(items: ReadonlyArray<MemoryItem>, filter: MemoryFilter, needle = ''): MemoryItem[] {
  const n = needle.trim().toLowerCase();
  return items.filter((i) => {
    if (!matches(i, n)) return false;
    if (filter === 'open') return i.kind === 'commitment' && !i.done;
    if (filter === 'decisions') return i.kind === 'decision';
    if (filter === 'people') return i.kind === 'person' || i.kind === 'note';
    return true;
  });
}

export interface PersonGroup { key: string; name: string; items: MemoryItem[] }

/** People view (Mem's people collections): rows grouped by who they are about; rows about nobody under "Other notes". */
export function groupByPerson(items: ReadonlyArray<MemoryItem>): PersonGroup[] {
  const groups = new Map<string, PersonGroup>();
  for (const i of items) {
    const who = i.about.length ? i.about : [{ name: '' }];
    for (const p of who) {
      const key = p.userId ?? (p.name ? `n:${p.name}` : 'other');
      const g = groups.get(key) ?? { key, name: p.name || 'Other notes', items: [] };
      if (!g.items.some((x) => x.id === i.id)) g.items.push(i);
      groups.set(key, g);
    }
  }
  return [...groups.values()].sort((a, b) => (a.key === 'other' ? 1 : b.key === 'other' ? -1 : b.items.length - a.items.length || a.name.localeCompare(b.name)));
}

export function shortDay(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** Where a row came from, for its small grey line: "Weekly sync, Nov 20 · edited". */
export function originLine(i: Pick<MemoryItem, 'meetingName' | 'meetingAt' | 'source'>): string {
  const from = i.meetingName ? `${i.meetingName}${i.meetingAt ? `, ${shortDay(i.meetingAt)}` : ''}` : 'Written by you';
  const how = i.source === 'edited' ? ' · edited' : i.source === 'ai' ? ' · written by AI' : '';
  return `${from}${how}`;
}

export const firstName = (name: string): string => name.trim().split(/\s+/)[0] || name;

/** The one sentence the brief leads with: "Last time with Sam (Weekly sync, Nov 20) you agreed: Launch in January." */
export function headline(b: Brief): string {
  const p = b.people.find((x) => x.last) ?? null;
  const last = p?.last ?? b.series?.last ?? null;
  if (!last) {
    const owed = b.people.find((x) => x.theyOwe.length || x.youOwe.length);
    return owed ? `${firstName(owed.name)} and you have open items from earlier meetings.` : '';
  }
  const where = `${last.meetingName}${last.meetingAt ? `, ${shortDay(last.meetingAt)}` : ''}`;
  const lead = p ? `Last time with ${firstName(p.name)} (${where})` : `Last time (${where})`;
  if (last.decisions.length) return `${lead} you agreed: ${last.decisions[0].text.replace(/\.$/, '')}.`;
  if (last.summary) return `${lead}: ${last.summary}`;
  return `${lead}.`;
}

/** Open items in the brief, once each, labelled with who owes them. */
export function briefOpen(b: Brief): Array<BriefItem & { who: string }> {
  const out: Array<BriefItem & { who: string }> = [];
  const add = (i: BriefItem, who: string) => { if (!out.some((x) => x.id === i.id)) out.push({ ...i, who }); };
  for (const p of b.people) {
    for (const i of p.theyOwe) add(i, firstName(p.name));
    for (const i of p.youOwe) add(i, 'You');
  }
  for (const i of b.series?.open ?? []) add(i, i.owner ? firstName(i.owner) : 'Someone');
  return out.slice(0, 8);
}

/** The calm line under a meeting about whether it is in your memory. */
export function rememberLine(s: { enabled: boolean; remembered: boolean; count: number }): string {
  if (!s.enabled) return 'Memory is off. Turn it on in Meetings > Memory.';
  if (!s.remembered) return 'Not in your memory.';
  return s.count > 0 ? `In your memory: ${s.count} thing${s.count === 1 ? '' : 's'} from this meeting. Only you see them.` : 'In your memory once the meeting ends. Only you see it.';
}

/** The check a note or edit gets before it is sent (the server checks again). */
export function memoryTextProblem(text: string): string | null {
  if (!text.trim()) return 'Write what to remember';
  return text.trim().length > MEMORY_TEXT_MAX ? `Keep it under ${MEMORY_TEXT_MAX} characters` : null;
}
