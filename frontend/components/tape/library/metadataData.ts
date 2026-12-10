'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

/**
 * A take's publishing copy (backend services/metadata): written by AI, or
 * without AI as a starter from the transcript's own words (`source`), and
 * the calls that change it. A draft for review; nothing is posted from it.
 */

export interface PlatformCopy {
  youtube: { title: string; description: string; tags: string[] };
  tiktok: { caption: string };
  linkedin: { post: string };
  instagram: { caption: string };
  x: { post: string };
  facebook: { title: string; description: string };
}

export interface Metadata {
  titles: string[];
  chosenTitle: string;
  description: string;
  tags: string[];
  hashtags: string[];
  platforms: PlatformCopy;
  source: 'ai' | 'starter';
  chaptersIncluded: boolean;
  transcriptMode: 'full' | 'summarised';
  edited: boolean;
  generatedAt: string;
}

export type Platform = 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'linkedin' | 'x';

/** Each platform's limits (their help pages); the server enforces the same numbers (X counts wide characters twice there). */
export const LIMITS = {
  youtubeTitle: 100, youtubeDescription: 5000, youtubeTags: 500, tiktokCaption: 2200, linkedinPost: 3000,
  instagramCaption: 2200, xPost: 280, facebookTitle: 255, facebookDescription: 5000,
} as const;

export interface MetadataEdit {
  chosenTitle?: string;
  platforms?: {
    youtube?: Partial<PlatformCopy['youtube']>; tiktok?: { caption: string }; linkedin?: { post: string };
    instagram?: { caption: string }; x?: { post: string }; facebook?: Partial<PlatformCopy['facebook']>;
  };
}

type Reply = { success?: boolean; message?: string; code?: string; status?: number; available?: boolean; metadata?: Metadata | null };

export interface MetadataState {
  loaded: boolean;
  available: boolean;
  metadata: Metadata | null;
  busy: boolean;
  error: string;
  saved: boolean;
  /** The server refused to write over the owner's edits; ask before replacing. */
  askReplace: boolean;
}

const INITIAL: MetadataState = { loaded: false, available: false, metadata: null, busy: false, error: '', saved: false, askReplace: false };

export function useTakeMetadata(takeId: string) {
  const [s, setS] = useState<MetadataState>(INITIAL);

  useEffect(() => {
    let live = true;
    void api.get(`/api/recordings/${takeId}/metadata`).then((r) => {
      if (!live) return;
      const b = r as Reply;
      setS({ ...INITIAL, loaded: true, available: Boolean(b.available), metadata: b.metadata ?? null, error: b.success ? '' : b.message || 'Could not load the titles and description.' });
    });
    return () => { live = false; };
  }, [takeId]);

  /** `mode` 'starter' writes from the transcript's own words without AI (always available). */
  const generate = useCallback(async (replace = false, mode: 'ai' | 'starter' = 'ai') => {
    setS((x) => ({ ...x, busy: true, error: '', askReplace: false }));
    const b = (await api.post(`/api/recordings/${takeId}/metadata/generate`, { replace, mode })) as Reply;
    if (b.success && b.metadata) { setS((x) => ({ ...x, busy: false, available: Boolean(b.available), metadata: b.metadata ?? null })); return; }
    // 503 with this code: the server has no AI key. Show the calm unavailable state, not an error.
    if (b.code === 'ai-unavailable') { setS((x) => ({ ...x, busy: false, available: false })); return; }
    setS((x) => ({ ...x, busy: false, askReplace: b.code === 'edited', error: b.code === 'edited' ? '' : b.message || 'Could not write them this time. Try again.' }));
  }, [takeId]);

  const save = useCallback(async (edit: MetadataEdit) => {
    setS((x) => ({ ...x, error: '', saved: false }));
    const b = (await api.patch(`/api/recordings/${takeId}/metadata`, edit)) as Reply;
    if (b.success && b.metadata) { setS((x) => ({ ...x, metadata: b.metadata ?? null, saved: true })); return; }
    setS((x) => ({ ...x, error: b.message || 'That change was not saved.' }));
  }, [takeId]);

  const cancelReplace = useCallback(() => setS((x) => ({ ...x, askReplace: false })), []);
  return { s, generate, save, cancelReplace };
}
