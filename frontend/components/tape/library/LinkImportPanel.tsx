'use client';

import { HowToConnect } from '../help/HowToConnect';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Link2, Loader2 } from 'lucide-react';
import { api } from '@/lib/api';
import { sizeText } from '@/lib/upload/addFiles';
import { BTN_SECONDARY, INPUT } from '../ui';

/**
 * Add recordings > From a link. Paste a direct link to a file (a Dropbox or
 * Google Drive share, a CDN address) and the server downloads it, safely
 * (backend services/urlImport/), then it is processed like an upload. A
 * YouTube or Vimeo page link is refused in one line: Cue does not take video
 * out of other sites' pages; the person downloads their original first.
 * Pattern from Descript's and Riverside's "import from URL": one field, a row
 * per import with its progress.
 */

interface Import { id: string; name: string; host: string; state: 'queued' | 'downloading' | 'reading' | 'done' | 'failed'; bytes: number; total: number | null; error?: string }

const POLL_MS = 1500;
const FINAL = new Set(['done', 'failed']);

function statusOf(i: Import): string {
  switch (i.state) {
    case 'queued': return 'Waiting to start';
    case 'downloading': return i.total ? `Downloading ${sizeText(i.bytes)} of ${sizeText(i.total)}` : `Downloading ${sizeText(i.bytes)}`;
    case 'reading': return 'Reading the file';
    case 'done': return 'Added';
    default: return i.error ?? 'The import did not work.';
  }
}

function ImportRow({ item, onChange }: { item: Import; onChange: (i: Import) => void }) {
  useEffect(() => {
    if (FINAL.has(item.state)) return;
    const id = window.setInterval(() => {
      void (api.get(`/api/imports/url/${item.id}`) as Promise<{ import?: Import }>).then((r) => { if (r.import) onChange(r.import); });
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [item.id, item.state, onChange]);
  const pct = item.total ? Math.min(100, (item.bytes / item.total) * 100) : null;
  return (
    <li className="px-4 py-3" data-testid="link-import" data-state={item.state}>
      <div className="flex items-center gap-3">
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium" title={item.name}>{item.name}</span>
        <span className="shrink-0 text-[13px] text-[#6B6F76]">{item.host}</span>
        {item.state === 'done' ? <Check size={16} aria-label="Added" /> : item.state !== 'failed' && <Loader2 size={16} className="animate-spin" aria-label="Importing" />}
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

export function LinkImportPanel({ ensureShow, onFileIn }: { ensureShow: () => Promise<string | null>; onFileIn: () => void }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [items, setItems] = useState<Import[]>([]);
  const told = useRef(onFileIn);
  useEffect(() => { told.current = onFileIn; });

  const start = async () => {
    setError('');
    if (!url.trim()) { setError('Paste a link to a video or audio file.'); return; }
    setBusy(true);
    try {
      const projectId = await ensureShow();
      if (!projectId) return;
      const r = (await api.post('/api/imports/url', { projectId, url: url.trim() })) as { import?: Import; message?: string };
      if (!r.import) { setError(r.message || 'The import could not start.'); return; }
      setItems((cur) => [r.import as Import, ...cur]);
      setUrl('');
    } finally {
      setBusy(false);
    }
  };
  const update = useCallback((next: Import) => {
    setItems((cur) => cur.map((i) => (i.id === next.id ? next : i)));
    if (next.state === 'done') told.current();
  }, []);

  return (
    <div className="space-y-4">
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void start(); }}>
        <label className="block text-[15px] font-semibold" htmlFor="import-url">Link to a video or audio file</label>
        <div className="flex gap-2">
          <input id="import-url" type="url" inputMode="url" autoComplete="off" spellCheck={false} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.dropbox.com/... or https://cdn.example.com/episode.mp4" className={`${INPUT} min-w-0 flex-1`} />
          <button type="submit" disabled={busy} className={BTN_SECONDARY}>{busy ? <Loader2 size={15} className="animate-spin" /> : <Link2 size={15} aria-hidden />} Import</button>
        </div>
        <p className="text-[13px] text-[#6B6F76]">MP4, MOV, WebM, MP3, WAV or M4A. Dropbox and Google Drive share links work when the file is shared with anyone who has the link. YouTube and Vimeo page links cannot be imported.</p>
        <p className="flex flex-wrap gap-x-4 gap-y-1"><HowToConnect guide="import-google-drive" label="Google Drive links" /><HowToConnect guide="import-dropbox" label="Dropbox links" /></p>
        {error && <p role="alert" className="text-[14px] text-[#C42A14]">{error}</p>}
      </form>
      {items.length > 0 && (
        <ul className="divide-y divide-[#E3E5E8] rounded-[16px] border-[1.5px] border-black" aria-label="Imports">
          {items.map((i) => <ImportRow key={i.id} item={i} onChange={update} />)}
        </ul>
      )}
    </div>
  );
}
