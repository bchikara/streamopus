import { sourceToEdited, type EditDoc } from './doc';
import { colorOf, firstName, uniquePeople, type Peer, type SavedNotice } from './collab';

/**
 * Co-editing phase 2, the rules only (tracker collab-coediting; UI in
 * components/tape/edit/collab/). Who is on the review page, where someone
 * just cut ("Maya cut here", in their colour, for a few seconds: Google Docs
 * shows the other person's edit appear at their coloured caret; Figma shows
 * a changed layer outlined in its editor's colour), which paragraph each
 * person is in, and following someone (Figma's observation mode). Checked by
 * __checks__/collab-view.check.mjs.
 */

/** Someone with a review link of this edit open (backend services/review/reviewPresence.ts). */
export interface Viewer { key: string; name: string; signedIn: boolean }

export function withViewer(list: Viewer[], v: Viewer, gone: boolean): Viewer[] {
  const rest = list.filter((x) => x.key !== v.key);
  return gone ? rest : [...rest, v];
}

/** "Rita on the review page", "2 people on the review page". */
export function viewersLine(list: Viewer[]): string {
  if (list.length === 0) return '';
  if (list.length === 1) return `${list[0].name ? firstName(list[0].name) : 'Someone'} is on the review page`;
  return `${list.length} people are on the review page`;
}

/** A stretch someone else just cut or brought back, SOURCE seconds, shown until `until` (ms). */
export interface ChangeMark { id: string; name: string; color: string; kind: 'cut' | 'restore'; from: number; to: number; until: number }
export const MARK_MS = 8000;
const MAX_MARKS = 12;

/** The marks a save notice brings (its own `cut`/`restored` stretches), added to those still showing. */
export function withMarks(list: ChangeMark[], n: Pick<SavedNotice, 'rev' | 'by' | 'cut' | 'restored'>, now: number): ChangeMark[] {
  const color = colorOf(n.by.id);
  const made = [
    ...(n.cut ?? []).map((r, i) => ({ id: `${n.rev}c${i}`, name: n.by.name, color, kind: 'cut' as const, from: r.from, to: r.to, until: now + MARK_MS })),
    ...(n.restored ?? []).map((r, i) => ({ id: `${n.rev}r${i}`, name: n.by.name, color, kind: 'restore' as const, from: r.from, to: r.to, until: now + MARK_MS })),
  ];
  return [...list.filter((m) => m.until > now && !made.some((x) => x.id === m.id)), ...made].slice(-MAX_MARKS);
}

/**
 * Where a mark shows on the timeline, EDITED seconds: a cut is the join where
 * the stretch was (a point), a restored stretch is where it plays now. Null
 * when the place itself was cut since.
 */
export function placeMark(doc: EditDoc, m: Pick<ChangeMark, 'kind' | 'from' | 'to'>): { from: number; to: number } | null {
  if (m.kind === 'cut') {
    const at = sourceToEdited(doc, m.from) ?? sourceToEdited(doc, m.to);
    return at === null ? null : { from: at, to: at };
  }
  const a = sourceToEdited(doc, m.from), b = sourceToEdited(doc, m.to);
  if (a === null && b === null) return null;
  const from = a ?? b ?? 0, to = b ?? a ?? 0;
  return { from: Math.min(from, to), to: Math.max(from, to) };
}

/** One person's place in the transcript: the word at their playhead (or the start of their selection). */
export interface PeerHint { cid: string; name: string; color: string; word: number }

/** Each other person's word, from their EDITED playhead: `wordAt` maps a SOURCE second to a word index (-1: none). */
export function peerHints(peers: Peer[], sourceOf: (edited: number) => number, wordAt: (source: number) => number): PeerHint[] {
  const out: PeerHint[] = [];
  for (const p of uniquePeople(peers)) {
    const t = typeof p.from === 'number' ? p.from : p.at;
    if (typeof t !== 'number') continue;
    const word = wordAt(sourceOf(t));
    if (word >= 0) out.push({ cid: p.cid, name: p.name, color: colorOf(p.userId), word });
  }
  return out;
}

/** The person being followed, while they are still here. */
export const followed = (peers: Peer[], cid: string | null): Peer | null => (cid ? peers.find((p) => p.cid === cid) ?? null : null);

/** A follower's player catches up when it is this far from the leader's playhead (playback moves a little between updates). */
export const FOLLOW_SLACK_SEC = 0.35;
export const needsSeek = (mine: number, theirs: number | undefined): boolean => typeof theirs === 'number' && Math.abs(mine - theirs) > FOLLOW_SLACK_SEC;

/**
 * Whether an event of one's own stops following (Figma: any own action does).
 * Pointer and wheel on the follow controls (avatars, Stop) are left to them.
 * Keys always stop, Escape first of all; only Enter or Space on a follow
 * control is left to its click, so a keyboard user can switch to another
 * person or press Stop. Modifier keys alone do nothing.
 */
export function stopsFollowing(e: { type: string; key?: string; inFollowUi: boolean }): boolean {
  if (e.type !== 'keydown') return !e.inFollowUi;
  if (e.key === 'Escape') return true;
  if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key ?? '')) return false;
  return !(e.inFollowUi && (e.key === 'Enter' || e.key === ' '));
}
