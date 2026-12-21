'use client';

import { useCallback, useState } from 'react';
import { getData } from '@/lib/net/loadError';
import { useApiData } from '@/lib/net/useApiData';
import type { MemoryItem } from '@/lib/meeting/memory';
import { useUndoDelete } from '@/lib/trash/useUndoDelete';
import { addMemoryNote, editMemory, forgetAllMemory, forgetMemory, saveMemoryOn, type MemoryReply } from '@/lib/meeting/memoryApi';

/**
 * The person's meeting memory in the Library (backend controllers/
 * meetingMemoryController.ts). Changes show at once and are sent straight
 * away; a refused change is put back and one calm line says so.
 */

function pick(b: Record<string, unknown>): MemoryReply | null {
  if (!Array.isArray(b.items)) return null;
  return { enabled: Boolean(b.enabled), items: b.items as MemoryItem[], aiAvailable: Boolean(b.aiAvailable) };
}

export function useMemory() {
  const q = useApiData<MemoryReply>('meeting-memory', () => getData('/api/meetings/memory', pick), { refreshOnReconnect: false });
  const [problem, setProblem] = useState<string | null>(null);
  const { setData, retry } = q;
  const undoToast = useUndoDelete();
  const patchItems = useCallback((fn: (items: MemoryItem[]) => MemoryItem[]) => {
    setData((prev) => (prev ? { ...prev, items: fn(prev.items) } : (prev as unknown as MemoryReply)));
  }, [setData]);

  const setOn = useCallback(async (enabled: boolean) => {
    setProblem(null);
    setData((prev) => (prev ? { ...prev, enabled } : (prev as unknown as MemoryReply)));
    const r = await saveMemoryOn(enabled);
    if (!r.ok) { setProblem(r.body?.message ?? 'Could not change memory. Try again.'); retry(); }
  }, [setData, retry]);

  const add = useCallback(async (text: string): Promise<boolean> => {
    setProblem(null);
    const r = await addMemoryNote(text);
    const item = r.body?.item;
    if (!r.ok || !item) { setProblem(r.body?.message ?? 'Could not save the note. Try again.'); return false; }
    patchItems((items) => [item, ...items]);
    return true;
  }, [patchItems]);

  const edit = useCallback(async (id: string, change: { text?: string; done?: boolean }): Promise<boolean> => {
    setProblem(null);
    patchItems((items) => items.map((i) => (i.id === id ? { ...i, ...change, source: change.text !== undefined && i.source !== 'manual' ? 'edited' : i.source } : i)));
    const r = await editMemory(id, change);
    const item = r.body?.item;
    if (!r.ok || !item) { setProblem(r.body?.message ?? 'Could not save that. Try again.'); retry(); return false; }
    patchItems((items) => items.map((i) => (i.id === id ? item : i)));
    return true;
  }, [patchItems, retry]);

  const forget = useCallback(async (id: string) => {
    setProblem(null);
    patchItems((items) => items.filter((i) => i.id !== id));
    const r = await forgetMemory(id);
    if (!r.ok) { setProblem(r.body?.message ?? 'Could not forget that. Try again.'); retry(); return; }
    // Forgotten at once (hidden from the assistant and briefs), with Undo for 10 s and the Trash for 30 days.
    undoToast('that memory', [{ kind: 'memory', id }], retry);
  }, [patchItems, retry, undoToast]);

  const forgetAll = useCallback(async (): Promise<boolean> => {
    setProblem(null);
    const r = await forgetAllMemory();
    if (!r.ok) { setProblem(r.body?.message ?? 'Could not forget everything. Try again.'); return false; }
    patchItems(() => []);
    return true;
  }, [patchItems]);

  return { q, problem, setOn, add, edit, forget, forgetAll };
}

export type MemoryApi = ReturnType<typeof useMemory>;
