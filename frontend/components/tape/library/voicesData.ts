'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { apiOrigin } from '@/lib/api-config';

/**
 * The AI voices (GET /api/voices) and making speech from text
 * (POST /api/voices/generate), shared by the voiceover maker and the AI
 * voice of a translation. `available` false: the speech service is not
 * running on this server; screens show one calm grey line, not an error.
 */

/** `languages`: what the voice can read (Cue's codes, from GET /api/voices); older servers send none. */
export interface Voice { id: string; name: string; gender: string; description: string; languages?: string[] }

/** Voices that read `language` (English when the server gives no list). */
export const voicesFor = (voices: ReadonlyArray<Voice>, language: string): Voice[] => voices.filter((v) => (v.languages ?? ['en']).includes(language));
export const MAX_SPEECH_CHARS = 20_000;
/** The code the server answers when a speech service is not set up (backend services/speechServices.ts). */
export const UNAVAILABLE = 'ai-unavailable';

export interface VoicesState { voices: Voice[] | null; available: boolean; error: string }

export function useVoices(): VoicesState {
  const [s, setS] = useState<VoicesState>({ voices: null, available: true, error: '' });
  useEffect(() => {
    let live = true;
    void api.get('/api/voices').then((r) => {
      if (!live) return;
      const b = r as { success?: boolean; voices?: Voice[]; available?: boolean };
      // Say why the list is empty instead of leaving a blank, disabled picker.
      setS({ voices: b.voices ?? [], available: b.available !== false, error: b.success === false ? 'Couldn’t load the voices. Try again in a minute.' : '' });
    });
    return () => { live = false; };
  }, []);
  return s;
}

export type Spoken = { file: File; url: string } | { unavailable: true } | { error: string };

/** Speech for `text` in `voiceId`, fetched into a File named `name` (extension added). */
export async function speak(text: string, voiceId: string, name: string, language?: string): Promise<Spoken> {
  const r = (await api.post('/api/voices/generate', { text, voiceId, ...(language ? { language } : {}) })) as { success?: boolean; code?: string; message?: string; audioUrl?: string };
  if (r.code === UNAVAILABLE) return { unavailable: true };
  if (!r.success || !r.audioUrl) return { error: r.message || 'The voice could not be made. Try again in a minute.' };
  try {
    const res = await fetch(`${apiOrigin()}/${r.audioUrl.replace(/^\/+/, '')}`, { credentials: 'include' });
    if (!res.ok) throw new Error('download');
    const blob = await res.blob();
    const ext = (r.audioUrl.match(/\.(\w+)$/)?.[1] ?? 'wav').toLowerCase();
    const file = new File([blob], `${name.replace(/[^\w\- ]+/g, '').trim() || 'Voice'}.${ext}`, { type: ext === 'mp3' ? 'audio/mpeg' : 'audio/wav' });
    return { file, url: URL.createObjectURL(file) };
  } catch {
    return { error: 'The voice was made but could not be fetched. Try again.' };
  }
}
