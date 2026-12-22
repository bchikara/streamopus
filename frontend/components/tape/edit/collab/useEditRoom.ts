'use client';

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useSocket } from '@/contexts/SocketContext';
import type { PlayerEngine } from '@/lib/edit/player/engine';
import { doingOf, firstName, selectionSpan, withPeer, type Peer, type SavedNotice } from '@/lib/edit/collab';
import { withMarks, withViewer, type ChangeMark, type Viewer } from '@/lib/edit/collabView';
import { applyWordFixes, rereadTakeWords } from '../captions/takeWords';
import type { Selection } from '../editor';
import type { EditStore } from '../useEditDoc';

/**
 * This editor in the edit's room (collab-coediting; server
 * socket/handlers/editRoomHandlers.ts): joins on every connect, keeps the
 * list of who else is here, sends where this person is (playhead, selection,
 * what they are working on, which panel is open) a few times a second at
 * most and every 15 s as a heartbeat, and merges in others' saves as their
 * notices arrive. Access is the server's: a viewer, or someone whose access
 * changed, is told and the store turns read only.
 *
 * Phase 2: a save notice also says where it cut, kept as coloured marks for
 * a few seconds ("Maya cut here", `marks`); another editor's transcript
 * corrections arrive as `edit:words` and show at once; people on the review
 * page come as `edit:viewer` (`viewers`). After a reconnect the join names
 * the revision last seen, and the saves made meanwhile come back from the
 * server's save log (who changed what) before the document is read once;
 * the transcripts are read again too.
 *
 * Seats (server utils/editSeats.ts): past the plan's editors at once, the
 * join answers `full` and this editor opens view-only with the server's one
 * line in the status (Google Docs / Figma: a file over its editor limit
 * opens view-only with a notice, never a blocking dialog). When someone
 * leaves (`edit:seat-free`) it joins again and, given a seat, says so once.
 */

const SEND_MS = 250;
const HEARTBEAT_MS = 15_000;
/** A tab not heard from for this long is taken off the list (it missed three heartbeats). */
const STALE_MS = 50_000;

export interface EditRoom { peers: Peer[]; viewers: Viewer[]; marks: ChangeMark[]; connected: boolean }
type Seen = Peer & { seenAt: number };

interface Ins { store: EditStore; player: PlayerEngine | null; selection: Selection; panel: string }
interface JoinAck { ok?: boolean; canEdit?: boolean; user?: string; people?: Peer[]; viewers?: Viewer[]; missed?: SavedNotice[]; full?: { cap: number; line: string } }
interface WordsNotice { editId?: string; recordingId: string; rev: number; words: Array<{ i: number; text: string; original?: string }>; by: { id: string; name: string } }

function presenceOf(ins: Ins): { at?: number; from?: number; to?: number; doing: string; panel: string } {
  const sel = ins.selection;
  const span = selectionSpan(ins.store.doc, sel && (sel.kind === 'range' ? { kind: 'range', from: sel.from, to: sel.to } : sel.kind === 'clip' ? { kind: 'clip', id: sel.id } : null));
  return { ...(ins.player ? { at: ins.player.time } : {}), ...(span ?? {}), doing: doingOf(ins.panel, sel?.kind ?? null, !ins.store.readOnly), panel: ins.panel };
}

/** The saves missed while away: their marks, one line, then the document once. */
function replay(missed: SavedNotice[], store: EditStore, setMarks: Put<ChangeMark[]>): void {
  const now = Date.now();
  setMarks((l) => missed.reduce((acc, n) => withMarks(acc, n, now), l));
  const lastBy = missed[missed.length - 1]?.by;
  const parts = [...new Set(missed.flatMap((n) => n.parts))];
  void store.pull(Number.MAX_SAFE_INTEGER, lastBy && parts.length ? { name: lastBy.name, parts } : null);
}

/** The seat line: said once when the edit is full, and once when a seat opens for this editor. */
function seatLine(store: EditStore, waiting: { current: boolean }, a: JoinAck): void {
  if (a.full) {
    if (!waiting.current) store.say(a.full.line);
    waiting.current = true;
  } else if (waiting.current && a.canEdit) {
    waiting.current = false;
    store.say('A spot opened: you can edit this now.');
  }
}

type Put<T> = Dispatch<SetStateAction<T>>;
interface RoomCtx { store: () => EditStore; me: { current: string | null }; stamp: (p: Peer) => Seen; setPeers: Put<Seen[]>; setViewers: Put<Viewer[]>; setMarks: Put<ChangeMark[]> }

/** What each room event does here. */
function roomEvents(editId: string, ctx: RoomCtx): Array<[string, (...args: unknown[]) => void]> {
  const { store, me, stamp, setPeers, setViewers, setMarks } = ctx;
  const mine = (d: { editId?: string } | undefined) => d?.editId === editId;
  const onPeer = (d: { editId?: string; peer?: Peer }) => { if (mine(d) && d.peer) { const p = stamp(d.peer); setPeers((l) => withPeer(l, p) as Seen[]); } };
  const onLeft = (d: { editId?: string; cid?: string }) => { if (mine(d)) setPeers((l) => l.filter((p) => p.cid !== d.cid)); };
  const onSaved = (d: SavedNotice) => {
    if (!mine(d)) return;
    if (d.by.id !== me.current && (d.cut?.length || d.restored?.length)) setMarks((l) => withMarks(l, d, Date.now()));
    void store().pull(d.rev, { name: d.by.name, parts: d.parts });
  };
  const onWords = (d: WordsNotice) => {
    if (!mine(d)) return;
    const done = applyWordFixes(d.recordingId, d.rev, d.words);
    if (done === 'applied' && d.by.id !== me.current) store().say(d.words.length === 1 ? `${firstName(d.by.name)} corrected “${d.words[0].text}”` : `${firstName(d.by.name)} corrected ${d.words.length} words`);
  };
  const onViewer = (d: { editId?: string; viewer?: Viewer; gone?: boolean }) => { if (mine(d) && d.viewer) { const v = d.viewer; setViewers((l) => withViewer(l, v, d.gone === true)); } };
  const onAccess = (d: { editId?: string; canEdit?: boolean }) => {
    if (!mine(d)) return;
    store().setReadOnly(!d.canEdit);
    store().say(d.canEdit ? 'You can edit this now.' : 'Your access changed: you can view this edit, not change it.');
  };
  const onGone = (d: { editId?: string }) => {
    if (!mine(d)) return;
    store().setReadOnly(true); setPeers([]); setViewers([]);
    store().say('You no longer have access to this edit.');
  };
  const h = <T,>(fn: (d: T) => void) => fn as unknown as (...args: unknown[]) => void;
  return [
    ['edit:here', h(onPeer)], ['edit:presence', h(onPeer)], ['edit:left', h(onLeft)], ['edit:saved', h(onSaved)],
    ['edit:words', h(onWords)], ['edit:viewer', h(onViewer)], ['edit:access', h(onAccess)], ['edit:gone', h(onGone)],
  ];
}

export function useEditRoom(editId: string, ins: Ins): EditRoom {
  const { socket, isConnected } = useSocket();
  const [peers, setPeers] = useState<Seen[]>([]);
  const [viewers, setViewers] = useState<Viewer[]>([]);
  const [marks, setMarks] = useState<ChangeMark[]>([]);
  const latest = useRef(ins);
  latest.current = ins;
  const joinedOnce = useRef(false);
  const me = useRef<string | null>(null);
  const waiting = useRef(false);

  useEffect(() => {
    if (!socket || !isConnected) return;
    const store = () => latest.current.store;
    const stamp = (p: Peer): Seen => ({ ...p, seenAt: Date.now() });
    const send = () => { socket.emit('edit:presence', { editId, ...presenceOf(latest.current) }); };
    const join = () => {
      const again = joinedOnce.current;
      socket.emit('edit:join', { editId, ...(again ? { since: store().saved.rev } : {}) }, (a: JoinAck | undefined) => {
        if (!a?.ok) return;
        me.current = a.user ?? null;
        setPeers((a.people ?? []).map(stamp));
        setViewers(a.viewers ?? []);
        store().setReadOnly(!a.canEdit);
        seatLine(store(), waiting, a);
        // Back after a drop: the saves made meanwhile (who and where), then the document once; the words again.
        if (again) { replay(a.missed ?? [], store(), setMarks); rereadTakeWords(); }
        joinedOnce.current = true;
        send();
      });
    };
    join();
    const onSeatFree = (d: { editId?: string }) => { if (d?.editId === editId && waiting.current) join(); };
    socket.on('edit:seat-free', onSeatFree);
    const on = roomEvents(editId, { store, me, stamp, setPeers, setViewers, setMarks });
    for (const [e, fn] of on) socket.on(e, fn);
    const beat = window.setInterval(() => {
      send();
      setPeers((l) => l.filter((p) => Date.now() - p.seenAt < STALE_MS));
      setMarks((l) => (l.some((m) => m.until <= Date.now()) ? l.filter((m) => m.until > Date.now()) : l));
    }, HEARTBEAT_MS);
    return () => {
      for (const [e, fn] of on) socket.off(e, fn);
      socket.off('edit:seat-free', onSeatFree);
      window.clearInterval(beat);
      socket.emit('edit:leave', { editId });
    };
  }, [socket, isConnected, editId]);

  // Marks fade out on their own time, not only on the heartbeat.
  useEffect(() => {
    if (marks.length === 0) return;
    const next = Math.min(...marks.map((m) => m.until)) - Date.now();
    const t = window.setTimeout(() => setMarks((l) => l.filter((m) => m.until > Date.now())), Math.max(50, next));
    return () => window.clearTimeout(t);
  }, [marks]);

  // The playhead: sent at most every SEND_MS while it moves.
  const player = ins.player;
  useEffect(() => {
    if (!socket || !isConnected || !player) return;
    let t = 0;
    const off = player.onTime(() => { if (!t) t = window.setTimeout(() => { t = 0; socket.emit('edit:presence', { editId, ...presenceOf(latest.current) }); }, SEND_MS); });
    return () => { off(); window.clearTimeout(t); };
  }, [socket, isConnected, editId, player]);

  // A new selection, panel or right to edit is told within a moment.
  const { selection, panel } = ins;
  const ro = ins.store.readOnly;
  useEffect(() => {
    if (!socket || !isConnected) return;
    const t = window.setTimeout(() => socket.emit('edit:presence', { editId, ...presenceOf(latest.current) }), SEND_MS);
    return () => window.clearTimeout(t);
  }, [socket, isConnected, editId, selection, panel, ro]);

  return { peers, viewers, marks, connected: Boolean(socket && isConnected) };
}
