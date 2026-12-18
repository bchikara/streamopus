/**
 * A meeting's notes as the page shows, edits and exports them (backend
 * controllers/meetingNotesController.ts). Pure, so
 * __checks__/meeting-notes-md.check.mjs runs it with nothing started.
 */

/** Same as files.ts clock (kept here so the check runs this file alone). */
function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

export interface NoteItem { id: string; text: string; lineId?: string; startMs?: number; /** The breakout room its line was said in (backend utils/meetingNotesRooms.ts). */ room?: string }
export interface ActionItem extends NoteItem { owner?: string; ownerUserId?: string; due?: string; dueText?: string; done: boolean }
export interface MeetingNotes {
  summary: string;
  decisions: NoteItem[];
  actions: ActionItem[];
  source: 'auto' | 'ai' | 'edited';
  writtenAt: string;
  editedAt?: string;
}

/** Where the notes came from, in a few words under the heading. */
export function sourceLine(n: Pick<MeetingNotes, 'source'>, saved: boolean): string {
  if (n.source === 'ai') return 'Written by AI from the transcript. Edit anything.';
  if (n.source === 'edited') return 'Edited. Changes save as you go.';
  return saved ? 'Read from the transcript. Edit anything.' : 'Read from the transcript as it stands. Edit anything to keep it.';
}

/** "Fri, Nov 27" for a yyyy-mm-dd day, read as that calendar day wherever the viewer is. */
export function dueLabel(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  if (!y || !m || !d) return day;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** The meeting page at a moment of the transcript (Ask results, notes items). */
export function momentHref(meetingId: string, startMs: number | undefined, lineId?: string): string {
  const q = new URLSearchParams();
  if (typeof startMs === 'number') q.set('t', String(Math.round(startMs)));
  if (lineId) q.set('line', lineId);
  const s = q.toString();
  return `/dashboard/library/meeting/${meetingId}${s ? `?${s}` : ''}`;
}

/** The line to open at: by id when it is there, else the last line starting at or before t. */
export function lineAt<L extends { id: string; startMs: number }>(lines: ReadonlyArray<L>, t: number | null, lineId: string | null): L | null {
  if (lineId) { const byId = lines.find((l) => l.id === lineId); if (byId) return byId; }
  if (t === null || !Number.isFinite(t)) return null;
  let best: L | null = null;
  for (const l of lines) if (l.startMs <= t && (!best || l.startMs >= best.startMs)) best = l;
  return best ?? lines[0] ?? null;
}

const esc = (s: string): string => s.replace(/\r?\n+/g, ' ').trim();

/** Markdown for docs, Notion, Linear or a chat message (Granola/Otter export the same three sections). */
export function notesMarkdown(title: string, when: Date, people: ReadonlyArray<string>, n: Pick<MeetingNotes, 'summary' | 'decisions' | 'actions'>): string {
  const out: string[] = [`# ${esc(title)}`, ''];
  const date = when.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  out.push(`${date}${people.length ? ` · ${people.join(', ')}` : ''}`, '');
  out.push('## Summary', '', n.summary.trim() || '_No summary._', '');
  out.push('## Decisions', '');
  if (n.decisions.length) n.decisions.forEach((d) => out.push(`- ${esc(d.text)}${typeof d.startMs === 'number' ? ` (${clock(d.startMs)})` : ''}`));
  else out.push('_None recorded._');
  out.push('', '## Action items', '');
  if (n.actions.length) {
    n.actions.forEach((a) => {
      const bits = [a.owner ? `**${esc(a.owner)}**` : '', esc(a.text), a.due ? `(due ${dueLabel(a.due)})` : ''].filter(Boolean);
      out.push(`- [${a.done ? 'x' : ' '}] ${bits.join(' ')}`);
    });
  } else out.push('_None recorded._');
  return `${out.join('\n')}\n`;
}

let seq = 0;
/** An id for an item a person adds (letters, digits, - and _ only, as the server asks). */
export function newItemId(kind: 'a' | 'd', now = Date.now()): string {
  seq = (seq + 1) % 1000;
  return `${kind}-new-${now.toString(36)}${seq}`;
}

export function replaceItem<T extends { id: string }>(list: ReadonlyArray<T>, id: string, patch: Partial<T>): T[] {
  return list.map((x) => (x.id === id ? { ...x, ...patch } : x));
}

/** Items left empty after editing are dropped before saving (the server refuses empty ones). */
export function cleanForSave(n: Pick<MeetingNotes, 'summary' | 'decisions' | 'actions'>): Pick<MeetingNotes, 'summary' | 'decisions' | 'actions'> {
  return {
    summary: n.summary,
    decisions: n.decisions.filter((d) => d.text.trim()),
    actions: n.actions.filter((a) => a.text.trim()),
  };
}

export function notesFileName(title: string): string {
  const base = title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Meeting';
  return `${base} - Notes.md`;
}
