'use client';

import { useEffect, useState } from 'react';
import { fourKCheck } from '@/lib/edit/exportsApi';
import type { Codec } from '@/lib/edit/exportOptions';

/** `codecs`: what the server can make; absent until it answers (every codec is offered meanwhile). */
export interface FourKAnswer { ok: boolean; why?: string; codecs?: Codec[]; /** Not on the plan (ProRes, DNxHR below Pro). */ locked?: Codec[]; lockedWhy?: string }

/**
 * Whether 4K is offered, from the server (it reads picture sizes that were never stored, once, and keeps
 * them). Asked when the sheet opens and again after each save; until it answers, `guess` (offers4k) stands.
 */
export function useFourK(editId: string, rev: number | undefined, guess: boolean): FourKAnswer {
  const [answer, setAnswer] = useState<FourKAnswer | null>(null);
  useEffect(() => {
    let live = true;
    void fourKCheck(editId).then((a) => { if (live && a) setAnswer(a); });
    return () => { live = false; };
  }, [editId, rev]);
  return answer ?? { ok: guess };
}
