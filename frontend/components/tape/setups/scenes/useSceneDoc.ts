'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { newId, type Layer, type Scene } from '@/lib/stage/scene';
import { describeChange } from './describeChange';
import { markDetached } from '@/lib/packs/look';

/**
 * The editor's document: the setup's scenes, with undo and redo and autosave.
 * Every committed change (end of a drag, an inspector edit) is one undo step
 * and is saved to the setup about a second later ("everything is saved",
 * owner 2026-11-11). Drags update live without filling the undo history.
 */

/** `conflict`: the scenes changed in another tab or device since this editor loaded them; nothing is saved until the host picks. */
export type SaveState = 'saved' | 'saving' | 'unsaved' | 'error' | 'conflict' | 'refused';

/** `saveUrl`: where the scenes are saved; the studio edits through the session (PUT /api/sessions/:id/scenes). */
export function useSceneDoc(setupId: string, initial: Scene[], initialRev = 0, saveUrl = `/api/setups/${setupId}`) {
  const [scenes, setScenes] = useState<Scene[]>(initial);
  const [save, setSave] = useState<SaveState>('saved');
  const [refusal, setRefusal] = useState<string | null>(null);
  const [, setDepth] = useState(0); // re-render when the history changes
  const committed = useRef(initial);
  const latest = useRef(initial);
  // Each history entry keeps the scenes and the name of the edit that left them.
  const past = useRef<Array<{ scenes: Scene[]; label: string }>>([]);
  const future = useRef<Array<{ scenes: Scene[]; label: string }>>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const timer = useRef<number>(0);
  const rev = useRef(initialRev);
  const blocked = useRef(false);

  const send = useCallback(async (next: Scene[], force: boolean) => {
    setSave('saving');
    const r = (await api.put(saveUrl, { scenes: next, scenesRev: rev.current, force })) as { success?: boolean; status?: number; message?: string; setup?: { scenesRev?: number } };
    if (r.success) { rev.current = r.setup?.scenesRev ?? rev.current + 1; setRefusal(null); setSave('saved'); return; }
    if (r.status === 409) { blocked.current = true; setSave('conflict'); return; }
    // Refused for what it changes (a producer's limits in the studio, or the show ended): the server's own line; an undo saves again.
    if (r.status === 403) { setRefusal(r.message ?? null); setSave('refused'); return; }
    setSave('error');
  }, [saveUrl]);
  const persist = useCallback((next: Scene[]) => {
    if (blocked.current) return;
    setSave('unsaved');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void send(next, false), 800);
  }, [send]);
  /** Conflict resolved by keeping this editor's version over the newer one. */
  const keepMine = useCallback(() => { blocked.current = false; void send(latest.current, true); }, [send]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const show = useCallback((next: Scene[]) => {
    committed.current = next;
    latest.current = next;
    setScenes(next);
    setDepth((d) => d + 1);
    persist(next);
  }, [persist]);

  /** Live change during a drag: shown at once, not yet an undo step. */
  const preview = useCallback((next: Scene[]) => { latest.current = next; setScenes(next); }, []);
  /** Finished change: one undo step, then saved. */
  // A pack layer moved or deleted here stops following pack updates (lib/packs/look.ts).
  const commit = useCallback((edited: Scene[]) => {
    const next = markDetached(committed.current, edited);
    past.current = [...past.current.slice(-99), { scenes: committed.current, label: describeChange(committed.current, next) }];
    future.current = [];
    show(next);
  }, [show]);
  /** End of a live change (a drag in a list): keep what is on screen as one undo step. */
  const settle = useCallback(() => {
    if (latest.current === committed.current) return;
    past.current = [...past.current.slice(-99), { scenes: committed.current, label: describeChange(committed.current, latest.current) }];
    future.current = [];
    show(markDetached(committed.current, latest.current));
  }, [show]);
  const undo = useCallback(() => {
    const prev = past.current.pop();
    if (!prev) return;
    future.current = [{ scenes: committed.current, label: prev.label }, ...future.current];
    setNotice(`Undid: ${prev.label}`);
    show(prev.scenes);
  }, [show]);
  const redo = useCallback(() => {
    const [next, ...rest] = future.current;
    if (!next) return;
    future.current = rest;
    past.current = [...past.current, { scenes: committed.current, label: next.label }];
    setNotice(`Redid: ${next.label}`);
    show(next.scenes);
  }, [show]);

  const clearNotice = useCallback(() => setNotice(null), []);
  return {
    scenes, save, refusal, preview, commit, settle, undo, redo, notice, clearNotice, keepMine,
    canUndo: past.current.length > 0, canRedo: future.current.length > 0,
    undoLabel: past.current[past.current.length - 1]?.label ?? null, redoLabel: future.current[0]?.label ?? null,
  };
}

export function patchLayer(scenes: Scene[], sceneId: string, layerId: string, patch: Partial<Layer>): Scene[] {
  return scenes.map((s) => (s.id !== sceneId ? s : { ...s, layers: s.layers.map((l) => (l.id === layerId ? { ...l, ...patch, props: { ...l.props, ...(patch.props ?? {}) } } : l)) }));
}

/** Several layers changed at once (a multi-selection moved, aligned or hidden together). */
export function patchLayers(scenes: Scene[], sceneId: string, patches: Record<string, Partial<Layer>>): Scene[] {
  return scenes.map((s) => (s.id !== sceneId ? s : { ...s, layers: s.layers.map((l) => (patches[l.id] ? { ...l, ...patches[l.id], props: { ...l.props, ...(patches[l.id].props ?? {}) } } : l)) }));
}

export function editScene(scenes: Scene[], sceneId: string, fn: (s: Scene) => Scene): Scene[] {
  return scenes.map((s) => (s.id === sceneId ? fn(s) : s));
}

/** A copy is the creator's own layer, never pack-owned. */
export const cloneLayer = ({ pack: _pack, ...l }: Layer): Layer => ({ ...l, id: newId(), name: `${l.name} copy`, x: l.x + 2, y: l.y + 2, crop: { ...l.crop }, props: { ...l.props } });
