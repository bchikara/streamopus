'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { RepurposeKind, RepurposeSource } from './repurposeText';

/** A take's written drafts (backend services/repurpose) and the calls that change them. */

export interface DraftVersion { index: number; source: RepurposeSource; savedAt: string; preview: string }

export interface Draft {
  kind: RepurposeKind;
  body: string;
  source: RepurposeSource;
  edited: boolean;
  transcriptMode: 'full' | 'summarised';
  generatedAt: string;
  updatedAt: string;
  versions: DraftVersion[];
  pushedTo?: { episodeId: string; at: string };
}

export interface EpisodeOption { id: string; title: string; podcastTitle: string; status: string; hasNotes: boolean }

type Reply = {
  success?: boolean; message?: string; code?: string; available?: boolean;
  drafts?: Draft[]; draft?: Draft; episodes?: EpisodeOption[];
};

export interface RepurposeState {
  loaded: boolean;
  available: boolean;
  drafts: Partial<Record<RepurposeKind, Draft>>;
  episodes: EpisodeOption[];
  /** The kind being written right now. */
  busy: RepurposeKind | null;
  error: string;
  saved: boolean;
  /** The server refused to write over the owner's text for this kind and mode; ask first. */
  askReplace: { kind: RepurposeKind; mode: 'ai' | 'starter' } | null;
  pushing: boolean;
}

const INITIAL: RepurposeState = { loaded: false, available: false, drafts: {}, episodes: [], busy: null, error: '', saved: false, askReplace: null, pushing: false };

const byKind = (list: Draft[] = []): Partial<Record<RepurposeKind, Draft>> => Object.fromEntries(list.map((d) => [d.kind, d]));

export function useRepurpose(takeId: string) {
  const [s, setS] = useState<RepurposeState>(INITIAL);
  const base = `/api/recordings/${takeId}/repurpose`;
  const put = useCallback((d: Draft) => setS((x) => ({ ...x, drafts: { ...x.drafts, [d.kind]: d } })), []);

  useEffect(() => {
    let live = true;
    void api.get(base).then((r) => {
      if (!live) return;
      const b = r as Reply;
      setS({ ...INITIAL, loaded: true, available: Boolean(b.available), drafts: byKind(b.drafts), episodes: b.episodes ?? [], error: b.success ? '' : b.message || 'Could not load the drafts.' });
    });
    return () => { live = false; };
  }, [base]);

  const generate = useCallback(async (kind: RepurposeKind, mode: 'ai' | 'starter', replace = false) => {
    setS((x) => ({ ...x, busy: kind, error: '', saved: false, askReplace: null }));
    const b = (await api.post(`${base}/${kind}/generate`, { mode, replace })) as Reply;
    if (b.success && b.draft) { put(b.draft); setS((x) => ({ ...x, busy: null })); return; }
    // 503 with this code: no AI key on the server. Show the calm not-set-up state, not an error.
    if (b.code === 'ai-unavailable') { setS((x) => ({ ...x, busy: null, available: false })); return; }
    const ask = b.code === 'edited';
    setS((x) => ({ ...x, busy: null, askReplace: ask ? { kind, mode } : null, error: ask ? '' : b.message || 'Could not write it this time. Try again.' }));
  }, [base, put]);

  const save = useCallback(async (kind: RepurposeKind, body: string) => {
    setS((x) => ({ ...x, error: '', saved: false }));
    const b = (await api.patch(`${base}/${kind}`, { body })) as Reply;
    if (b.success && b.draft) { put(b.draft); setS((x) => ({ ...x, saved: true })); return; }
    setS((x) => ({ ...x, error: b.message || 'That change was not saved.' }));
  }, [base, put]);

  const restore = useCallback(async (kind: RepurposeKind, version: number) => {
    setS((x) => ({ ...x, error: '', saved: false }));
    const b = (await api.post(`${base}/${kind}/restore`, { version })) as Reply;
    if (b.success && b.draft) { put(b.draft); setS((x) => ({ ...x, saved: true })); return; }
    setS((x) => ({ ...x, error: b.message || 'Could not restore that version.' }));
  }, [base, put]);

  const pushToEpisode = useCallback(async (episodeId: string) => {
    setS((x) => ({ ...x, error: '', pushing: true }));
    const b = (await api.post(`${base}/show-notes/episode`, { episodeId })) as Reply;
    if (b.success && b.draft) {
      put(b.draft);
      setS((x) => ({ ...x, pushing: false, episodes: x.episodes.map((e) => (e.id === episodeId ? { ...e, hasNotes: true } : e)) }));
      return;
    }
    setS((x) => ({ ...x, pushing: false, error: b.message || 'The episode was not updated.' }));
  }, [base, put]);

  const cancelReplace = useCallback(() => setS((x) => ({ ...x, askReplace: null })), []);
  return { s, generate, save, restore, pushToEpisode, cancelReplace, put };
}
