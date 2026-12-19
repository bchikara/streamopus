'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { loadBin, type BinFolder, type BinItem } from '@/lib/edit/api';
import { withMove } from '@/lib/edit/mediaBin';
import { listOtherShows, makeFolder, moveItem, removeFolder, removeItem, renameFolder, renameItem, type Done, type OtherShow } from '@/lib/edit/mediaBinApi';
import { logger } from '@/lib/logger';

/**
 * The media bin's state: the show listed (the edit's own, or another of the owner's shows to add from), its
 * items and folders, and every change to them. Changes show at once and are put back with the reason when the
 * server refuses them (Linear's and Figma's optimistic lists).
 */

const POLL_MS = 4000;

export interface BinActions {
  newFolder: () => Promise<string | null>;
  renameFolder: (id: string, name: string) => Promise<string | null>;
  deleteFolder: (id: string) => Promise<string | null>;
  move: (itemId: string, folderId: string | null) => Promise<string | null>;
  renameItem: (itemId: string, name: string) => Promise<string | null>;
  removeItem: (itemId: string) => Promise<Done<true>>;
}

function useOtherShows(editId: string, wanted: boolean) {
  const [shows, setShows] = useState<OtherShow[] | null>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (!wanted || asked.current) return;
    asked.current = true;
    void listOtherShows(editId).then((s) => { if (!s) { asked.current = false; logger.warn('editor: other shows did not load'); } setShows(s ?? []); });
  }, [editId, wanted]);
  return shows;
}

export function useBin(editId: string) {
  const [items, setItems] = useState<BinItem[] | null>(null);
  const [folders, setFolders] = useState<BinFolder[]>([]);
  const [showId, setShowId] = useState('');
  /** null: the edit's own show; else another show of the owner. */
  const [other, setOther] = useState<string | null>(null);
  const [otherMode, setOtherMode] = useState(false);
  const [failed, setFailed] = useState(false);
  const shows = useOtherShows(editId, otherMode);
  const viewing = otherMode ? other : null;
  const refresh = useCallback(async () => {
    if (otherMode && !other) { setItems([]); return; }
    const r = await loadBin(editId, viewing ?? undefined);
    if (!r) { setFailed(true); return; }
    setFailed(false); setShowId(r.showId); setItems(r.items); setFolders(r.folders);
  }, [editId, viewing, otherMode, other]);
  useEffect(() => { setItems(null); void refresh(); }, [refresh]);
  // While something is being prepared, ask again now and then (Descript's Activity panel updates by itself).
  const waiting = items?.some((i) => i.state === 'preparing') ?? false;
  useEffect(() => {
    if (!waiting) return;
    const id = window.setInterval(() => { if (!document.hidden) void refresh(); }, POLL_MS);
    return () => window.clearInterval(id);
  }, [waiting, refresh]);
  // The first other show is opened when switching to "Other shows".
  useEffect(() => { if (otherMode && !other && shows?.length) setOther(shows[0].id); }, [otherMode, other, shows]);

  const actions = useBinActions(editId, folders, setFolders, setItems, refresh);
  return { items, folders, showId, failed, refresh, otherMode, setOtherMode, other, setOther, shows, foreign: otherMode, actions };
}

type Setter<T> = (fn: (cur: T) => T) => void;

function useBinActions(editId: string, folders: BinFolder[], setFolders: Setter<BinFolder[]>, setItems: Setter<BinItem[] | null>, refresh: () => Promise<void>): BinActions {
  const undo = (before: BinFolder[]) => setFolders(() => before);
  const fail = <T>(d: Done<T>): string | null => (d.ok ? null : d.message);
  return {
    newFolder: async () => {
      const d = await makeFolder(editId);
      if (d.ok) setFolders((cur) => [...cur, d.value]);
      return d.ok ? d.value.id : null;
    },
    renameFolder: async (id, name) => {
      const before = folders;
      setFolders((cur) => cur.map((f) => (f.id === id ? { ...f, name } : f)));
      const d = await renameFolder(editId, id, name);
      if (!d.ok) undo(before);
      return fail(d);
    },
    deleteFolder: async (id) => {
      const before = folders;
      setFolders((cur) => cur.filter((f) => f.id !== id));
      const d = await removeFolder(editId, id);
      if (!d.ok) undo(before);
      return fail(d);
    },
    move: async (itemId, folderId) => {
      const before = folders;
      setFolders((cur) => withMove(cur, itemId, folderId));
      const d = await moveItem(editId, itemId, folderId);
      if (!d.ok) undo(before);
      return fail(d);
    },
    renameItem: async (itemId, name) => {
      const d = await renameItem(editId, itemId, name);
      if (d.ok) setItems((cur) => cur?.map((i) => (i.id === itemId ? { ...i, name: d.value } : i)) ?? cur);
      return fail(d);
    },
    removeItem: async (itemId) => {
      const d = await removeItem(editId, itemId);
      if (d.ok) { setItems((cur) => cur?.filter((i) => i.id !== itemId) ?? cur); setFolders((cur) => withMove(cur, itemId, null)); void refresh(); }
      return d;
    },
  };
}
