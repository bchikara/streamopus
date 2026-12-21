'use client';

import { useEffect, useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import { api } from '@/lib/api';
import { sizeText } from '@/lib/upload/addFiles';
import { FOCUS } from '../ui';

/**
 * The per-file list under Add recordings > Cloud or link: one row per import
 * (a pasted link, a Google Drive file or a Dropbox file), polled while the
 * server downloads and reads it, with Cancel while it is still downloading.
 * Pattern from Descript's and VEED's import list and Google Drive's upload
 * panel: a row per file, a bar while it moves, the reason in one line when it
 * fails.
 */

export type ImportState = 'queued' | 'downloading' | 'reading' | 'done' | 'failed' | 'cancelled';
export interface ImportItem { id: string; source?: 'link' | 'drive' | 'dropbox'; name: string; host: string; state: ImportState; bytes: number; total: number | null; error?: string }

const POLL_MS = 1500;
const FINAL = new Set<ImportState>(['done', 'failed', 'cancelled']);
const FROM: Record<string, string> = { drive: 'Google Drive', dropbox: 'Dropbox' };

function statusOf(i: ImportItem): string {
  switch (i.state) {
    case 'queued': return 'Waiting to start';
    case 'downloading': return i.total ? `Downloading ${sizeText(i.bytes)} of ${sizeText(i.total)}` : `Downloading ${sizeText(i.bytes)}`;
    case 'reading': return 'Reading the file';
    case 'done': return 'Added';
    case 'cancelled': return 'Cancelled';
    default: return i.error ?? 'The import did not work.';
  }
}

function ImportRow({ item, onChange }: { item: ImportItem; onChange: (i: ImportItem) => void }) {
  const [stopping, setStopping] = useState(false);
  useEffect(() => {
    if (FINAL.has(item.state)) return;
    const id = window.setInterval(() => {
      void (api.get(`/api/imports/url/${item.id}`) as Promise<{ import?: ImportItem }>).then((r) => { if (r.import) onChange(r.import); });
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [item.id, item.state, onChange]);
  const cancel = async () => {
    setStopping(true);
    try {
      const r = (await api.post(`/api/imports/url/${item.id}/cancel`)) as { import?: ImportItem };
      if (r.import) onChange(r.import);
    } finally {
      setStopping(false);
    }
  };
  const pct = item.total ? Math.min(100, (item.bytes / item.total) * 100) : null;
  const canCancel = item.state === 'queued' || item.state === 'downloading';
  return (
    <li className="px-4 py-3" data-testid="link-import" data-state={item.state} data-source={item.source ?? 'link'}>
      <div className="flex items-center gap-3">
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium" title={item.name}>{item.name}</span>
        <span className="shrink-0 text-[13px] text-[#6B6F76]">{FROM[item.source ?? ''] ?? item.host}</span>
        {item.state === 'done' && <Check size={16} aria-label="Added" />}
        {!FINAL.has(item.state) && <Loader2 size={16} className="animate-spin" aria-label="Importing" />}
        {canCancel && (
          <button type="button" onClick={() => void cancel()} disabled={stopping} aria-label={`Cancel ${item.name}`} className={`grid h-6 w-6 place-items-center rounded-full hover:bg-[#F6F7F8] disabled:opacity-40 ${FOCUS}`}><X size={14} /></button>
        )}
      </div>
      <p className={`mt-1 text-[13px] ${item.state === 'failed' ? 'text-[#C42A14]' : 'text-[#6B6F76]'}`} role={item.state === 'failed' ? 'alert' : undefined}>{statusOf(item)}</p>
      {item.state === 'downloading' && pct !== null && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#E3E5E8]" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={`${item.name} download`}>
          <div className="h-full rounded-full bg-black transition-[width]" style={{ width: `${pct}%` }} />
        </div>
      )}
    </li>
  );
}

export function ImportList({ items, onChange }: { items: ImportItem[]; onChange: (i: ImportItem) => void }) {
  if (items.length === 0) return null;
  return (
    <ul className="tape-list divide-y divide-[#E3E5E8] rounded-[16px] border-[1.5px] border-black" aria-label="Imports">
      {items.map((i) => <ImportRow key={i.id} item={i} onChange={onChange} />)}
    </ul>
  );
}
