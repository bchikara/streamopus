'use client';

import { useState } from 'react';
import { Download } from 'lucide-react';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import { BTN_SECONDARY } from '@/components/tape/ui';

/** Questions or poll results as CSV (backend GET /api/sessions/:id/interact/export), for the host and producers. */

type What = 'questions' | 'polls';

async function download(sessionId: string, what: What): Promise<boolean> {
  try {
    const token = localStorage.getItem('token');
    const r = await fetch(`${API_BASE_URL}/api/sessions/${sessionId}/interact/export?what=${what}`, { credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!r.ok) throw new Error(String(r.status));
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = `cue-${what}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch (error) {
    logger.warn('[interact] export failed', { what, error: (error as Error).message });
    return false;
  }
}

export function ExportButtons({ sessionId }: { sessionId: string }) {
  const [state, setState] = useState<'idle' | 'working' | 'error'>('idle');
  const run = async (what: What) => {
    setState('working');
    setState((await download(sessionId, what)) ? 'idle' : 'error');
  };
  return (
    <div className="space-y-1.5">
      <div className="flex gap-2">
        <button type="button" disabled={state === 'working'} onClick={() => void run('questions')} className={`${BTN_SECONDARY} flex-1`}><Download size={14} aria-hidden="true" /> Questions CSV</button>
        <button type="button" disabled={state === 'working'} onClick={() => void run('polls')} className={`${BTN_SECONDARY} flex-1`}><Download size={14} aria-hidden="true" /> Polls CSV</button>
      </div>
      {state === 'error' && <p role="status" className="px-1 text-[12px] text-[#4A4E55]">Could not download. Try again.</p>}
    </div>
  );
}
