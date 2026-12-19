import { spans, type EditDoc } from './doc';

/**
 * Presence in the editor, the rules only (tracker collab-coediting, phase 1;
 * the server side is backend utils/editPresence.ts and services/editRoom.ts).
 * Who is here, the colour each person keeps, and the plain words for what
 * they are doing ("Maya is editing the captions").
 */

/** One other person with this edit open (one per tab: `cid` is the tab's socket). Times are EDITED seconds. */
/** `panel`: the side panel they have open (a follower opens the same one, phase 2). */
export interface Peer { cid: string; userId: string; name: string; canEdit: boolean; at?: number; from?: number; to?: number; doing?: Doing; panel?: string }

/** What someone is working on: a word from a fixed list (the server refuses anything else). */
export type Doing = 'cuts' | 'captions' | 'transcript' | 'layout' | 'titles' | 'added' | 'transitions' | 'sound' | 'people' | 'media' | 'chapters' | 'comments' | 'versions' | 'templates' | 'ask' | 'chat' | 'markers' | 'viewing';

/** The `edit:saved` notice: someone stored revision `rev`, changing these top-level parts; `cut`/`restored` are the stretches of the take (SOURCE seconds) it cut or brought back. */
export interface SavedNotice { editId: string; rev: number; by: { id: string; name: string }; parts: string[]; renamed: boolean; cut?: Array<{ from: number; to: number }>; restored?: Array<{ from: number; to: number }> }

/**
 * Colours people keep for the whole visit (Figma's multiplayer cursors): never
 * lime (the main action and the playhead) or red (recording, danger), each dark
 * enough for white initials.
 */
export const PEER_COLORS = ['#2F6BFF', '#8B3FD9', '#0E8A86', '#C2410C', '#BE185D', '#4D7C0F', '#1D4ED8', '#7C2D12'] as const;

export function colorOf(userId: string): string {
  let h = 0;
  for (let i = 0; i < userId.length; i++) h = (h * 31 + userId.charCodeAt(i)) >>> 0;
  return PEER_COLORS[h % PEER_COLORS.length];
}

export const initialsOf = (name: string): string => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const s = parts.length > 1 ? `${parts[0][0]}${parts[parts.length - 1][0]}` : (parts[0] ?? '?').slice(0, 2);
  return s.toUpperCase();
};

export const firstName = (name: string): string => name.trim().split(/\s+/)[0] || 'Someone';

const BY_PANEL: Record<string, Doing> = {
  people: 'people', media: 'media', transcript: 'transcript', assist: 'ask', captions: 'captions', layout: 'layout', titles: 'titles',
  added: 'added', transitions: 'transitions', sound: 'sound', versions: 'versions', chapters: 'chapters', templates: 'templates', comments: 'comments', chat: 'chat',
};
const BY_SELECTION: Record<string, Doing> = { clip: 'cuts', range: 'cuts', join: 'transitions', overlay: 'added', layout: 'layout', angle: 'layout', sound: 'sound', marker: 'markers', chapter: 'chapters', many: 'cuts' };

/** What this person is doing, from their selection first, else their open panel. Viewers are watching. */
export function doingOf(panel: string, selection: string | null, canEdit: boolean): Doing {
  if (!canEdit) return 'viewing';
  return (selection && BY_SELECTION[selection]) || BY_PANEL[panel] || 'cuts';
}

const PHRASE: Record<Doing, string> = {
  cuts: 'editing the cuts', captions: 'editing the captions', transcript: 'in the transcript', layout: 'changing the layout', titles: 'editing titles',
  added: 'working on added layers', transitions: 'working on transitions', sound: 'working on the sound', people: 'adjusting people', media: 'in the media bin',
  chapters: 'editing chapters', comments: 'reading comments', versions: 'looking at versions', templates: 'looking at templates', ask: 'asking the editor',
  chat: 'reading the chat', markers: 'placing markers', viewing: 'watching',
};
export const phraseOf = (d: Doing | undefined): string => PHRASE[d ?? 'cuts'];

/** One line about everyone else here: "Maya is editing the captions", "Maya and 2 others are here". */
export function activityLine(peers: Peer[]): string {
  const people = uniquePeople(peers);
  if (people.length === 0) return '';
  const first = people[0];
  if (people.length === 1) return `${firstName(first.name)} is ${phraseOf(first.doing)}`;
  return `${firstName(first.name)} and ${people.length - 1} ${people.length === 2 ? 'other' : 'others'} are here`;
}

/** One entry per person (several tabs of one person show once: the most recent tab wins). */
export function uniquePeople(peers: Peer[]): Peer[] {
  const by = new Map<string, Peer>();
  for (const p of peers) by.set(p.userId, p);
  return [...by.values()];
}

/** Someone else doing the same part as me right now (a soft heads-up, never a lock). */
export function sameWork(peers: Peer[], mine: Doing): Peer | null {
  if (mine === 'viewing') return null;
  return uniquePeople(peers).find((p) => p.canEdit && p.doing === mine) ?? null;
}

/** The selection as a stretch of EDITED time to show to others: a range, or a clip's place. */
export function selectionSpan(doc: EditDoc, sel: { kind: string; id?: string; from?: number; to?: number } | null): { from: number; to: number } | null {
  if (!sel) return null;
  if (sel.kind === 'range' && typeof sel.from === 'number' && typeof sel.to === 'number') return { from: sel.from, to: sel.to };
  if (sel.kind === 'clip' && sel.id) {
    const s = spans(doc).find((x) => x.clip.id === sel.id);
    return s ? { from: s.from, to: s.to } : null;
  }
  return null;
}

/** Updates the list with one person's latest presence (by tab). */
export function withPeer(list: Peer[], p: Peer): Peer[] {
  const i = list.findIndex((x) => x.cid === p.cid);
  if (i < 0) return [...list, p];
  const next = list.slice();
  next[i] = p;
  return next;
}
