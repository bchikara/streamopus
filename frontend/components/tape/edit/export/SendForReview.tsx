'use client';

import { useState } from 'react';
import { Loader2, Send } from 'lucide-react';
import { api } from '@/lib/api';
import { BTN_SECONDARY } from '../../ui';
import type { EditStore } from '../useEditDoc';
import type { Exports } from './useExports';

/**
 * Send for review before the final export (Riverside's and Kapwing's share of
 * an edit in progress): one button that saves, makes a quick 720p preview with
 * the normal export pipeline (backend services/review/reviewPreview.ts) and,
 * once it is ready, a review link; the link arrives in the inbox and the
 * preview shows in "Made from this edit". No settings to pick: the full
 * export stays below for the final file.
 */
export function SendForReview({ editId, store, exports }: { editId: string; store: Pick<EditStore, 'flush'>; exports: Pick<Exports, 'refresh'> }) {
  const [state, setState] = useState<'idle' | 'busy' | 'started'>('idle');
  const [problem, setProblem] = useState('');
  const go = async () => {
    setState('busy'); setProblem('');
    const done = await store.flush();
    if (!done.ok) { setState('idle'); setProblem('Save the edit first, then send it for review.'); return; }
    const r = await api.post<unknown>(`/api/edits/${encodeURIComponent(editId)}/review-preview`, { rev: done.rev, access: 'comment', expiresInDays: 30 });
    if (r.success === false) { setState('idle'); setProblem(r.message || 'The preview did not start. Try again.'); return; }
    setState('started');
    void exports.refresh();
  };
  return (
    <section aria-label="Send for review" className="space-y-1.5 rounded-[14px] bg-[#F6F7F8] px-3 py-2.5" data-testid="send-for-review" data-state={state}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-[#2B2E33]">{state === 'started' ? 'Making a quick preview. The review link arrives in your inbox when it is ready.' : 'Get feedback before the final: a quick 720p preview with a review link.'}</p>
        {state !== 'started' && <button type="button" disabled={state === 'busy'} onClick={() => void go()} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`} data-testid="send-for-review-go">{state === 'busy' ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Send size={13} aria-hidden />} Send for review</button>}
      </div>
      {problem && <p role="status" className="text-[13px] text-black">{problem}</p>}
    </section>
  );
}
