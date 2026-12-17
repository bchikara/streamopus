'use client';

import { useEffect, useRef, useState } from 'react';
import { useSocket } from '@/contexts/SocketContext';
import type { PlayerEngine } from '@/lib/edit/player/engine';
import { doingOf, selectionSpan, withPeer, type Peer, type SavedNotice } from '@/lib/edit/collab';
import type { Selection } from '../editor';
import type { EditStore } from '../useEditDoc';

/**
 * This editor in the edit's room (collab-coediting, phase 1; server
 * socket/handlers/editRoomHandlers.ts): joins on every connect, keeps the
 * list of who else is here, sends where this person is (playhead, selection,
 * what they are working on) a few times a second at most and every 15 s as
 * a heartbeat, and merges in others' saves as their notices arrive. After a
 * reconnect it asks for the stored edit once, in case a notice was missed.
 * Access is the server's: a viewer, or someone whose access changed, is told
 * and the store turns read only.
 */

const SEND_MS = 250;
const HEARTBEAT_MS = 15_000;
/** A tab not heard from for this long is taken off the list (it missed three heartbeats). */
const STALE_MS = 50_000;

export interface EditRoom { peers: Peer[]; connected: boolean }
type Seen = Peer & { seenAt: number };

interface Ins { store: EditStore; player: PlayerEngine | null; selection: Selection; panel: string }

function presenceOf(ins: Ins): { at?: number; from?: number; to?: number; doing: string } {
  const sel = ins.selection;
  const span = selectionSpan(ins.store.doc, sel && (sel.kind === 'range' ? { kind: 'range', from: sel.from, to: sel.to } : sel.kind === 'clip' ? { kind: 'clip', id: sel.id } : null));
  return { ...(ins.player ? { at: ins.player.time } : {}), ...(span ?? {}), doing: doingOf(ins.panel, sel?.kind ?? null, !ins.store.readOnly) };
}

export function useEditRoom(editId: string, ins: Ins): EditRoom {
  const { socket, isConnected } = useSocket();
  const [peers, setPeers] = useState<Seen[]>([]);
  const latest = useRef(ins);
  latest.current = ins;
  const joinedOnce = useRef(false);

  useEffect(() => {
    if (!socket || !isConnected) return;
    const store = () => latest.current.store;
    const stamp = (p: Peer): Seen => ({ ...p, seenAt: Date.now() });
    const send = () => { socket.emit('edit:presence', { editId, ...presenceOf(latest.current) }); };
    socket.emit('edit:join', { editId }, (a: { ok?: boolean; canEdit?: boolean; people?: Peer[] } | undefined) => {
      if (!a?.ok) return;
      setPeers((a.people ?? []).map(stamp));
      store().setReadOnly(!a.canEdit);
      // Back after a drop: anything saved meanwhile is merged now.
      if (joinedOnce.current) void store().pull(Number.MAX_SAFE_INTEGER, null);
      joinedOnce.current = true;
      send();
    });
    const mine = (d: { editId?: string } | undefined) => d?.editId === editId;
    const onPeer = (d: { editId?: string; peer?: Peer }) => { if (mine(d) && d.peer) { const p = stamp(d.peer); setPeers((l) => withPeer(l, p) as Seen[]); } };
    const onLeft = (d: { editId?: string; cid?: string }) => { if (mine(d)) setPeers((l) => l.filter((p) => p.cid !== d.cid)); };
    const onSaved = (d: SavedNotice) => { if (mine(d)) void store().pull(d.rev, { name: d.by.name, parts: d.parts }); };
    const onAccess = (d: { editId?: string; canEdit?: boolean }) => {
      if (!mine(d)) return;
      store().setReadOnly(!d.canEdit);
      store().say(d.canEdit ? 'You can edit this now.' : 'Your access changed: you can view this edit, not change it.');
    };
    const onGone = (d: { editId?: string }) => {
      if (!mine(d)) return;
      store().setReadOnly(true); setPeers([]);
      store().say('You no longer have access to this edit.');
    };
    socket.on('edit:here', onPeer); socket.on('edit:presence', onPeer); socket.on('edit:left', onLeft);
    socket.on('edit:saved', onSaved); socket.on('edit:access', onAccess); socket.on('edit:gone', onGone);
    const beat = window.setInterval(() => { send(); setPeers((l) => l.filter((p) => Date.now() - p.seenAt < STALE_MS)); }, HEARTBEAT_MS);
    return () => {
      socket.off('edit:here', onPeer); socket.off('edit:presence', onPeer); socket.off('edit:left', onLeft);
      socket.off('edit:saved', onSaved); socket.off('edit:access', onAccess); socket.off('edit:gone', onGone);
      window.clearInterval(beat);
      socket.emit('edit:leave', { editId });
    };
  }, [socket, isConnected, editId]);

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

  return { peers, connected: Boolean(socket && isConnected) };
}
