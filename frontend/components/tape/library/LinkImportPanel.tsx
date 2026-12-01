'use client';

import { HowToConnect } from '../help/HowToConnect';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link2, Loader2 } from 'lucide-react';
import { api } from '@/lib/api';
import { BTN_SECONDARY, INPUT } from '../ui';
import { CloudImport } from './CloudImport';
import { ImportList, type ImportItem } from './ImportList';

/**
 * Add recordings > Cloud or link. Google Drive and Dropbox buttons open the
 * services' own pickers (CloudImport.tsx); below them, paste a direct link to a file (a Dropbox or
 * Google Drive share, a CDN address) and the server downloads it, safely
 * (backend services/urlImport/), then it is processed like an upload. A
 * YouTube or Vimeo page link is refused in one line: Cue does not take video
 * out of other sites' pages; the person downloads their original first.
 * Pattern from Descript's and Riverside's "import from URL": one field, a row
 * per import with its progress (ImportList.tsx), cloud picks included.
 */

export function LinkImportPanel({ ensureShow, onFileIn }: { ensureShow: () => Promise<string | null>; onFileIn: () => void }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [items, setItems] = useState<ImportItem[]>([]);
  const told = useRef(onFileIn);
  useEffect(() => { told.current = onFileIn; });

  const start = async () => {
    setError('');
    if (!url.trim()) { setError('Paste a link to a video or audio file.'); return; }
    setBusy(true);
    try {
      const projectId = await ensureShow();
      if (!projectId) return;
      const r = (await api.post('/api/imports/url', { projectId, url: url.trim() })) as { import?: ImportItem; message?: string };
      if (!r.import) { setError(r.message || 'The import could not start.'); return; }
      setItems((cur) => [r.import as ImportItem, ...cur]);
      setUrl('');
    } finally {
      setBusy(false);
    }
  };
  const update = useCallback((next: ImportItem) => {
    setItems((cur) => cur.map((i) => (i.id === next.id ? next : i)));
    if (next.state === 'done') told.current();
  }, []);

  return (
    <div className="space-y-4">
      <CloudImport ensureShow={ensureShow} onStarted={(fresh) => setItems((cur) => [...fresh, ...cur])} />
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void start(); }}>
        <label className="block text-[15px] font-semibold" htmlFor="import-url">Link to a video or audio file</label>
        <div className="flex gap-2">
          <input id="import-url" type="url" inputMode="url" autoComplete="off" spellCheck={false} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.dropbox.com/... or https://cdn.example.com/episode.mp4" className={`${INPUT} min-w-0 flex-1`} />
          <button type="submit" disabled={busy} className={BTN_SECONDARY}>{busy ? <Loader2 size={15} className="animate-spin" /> : <Link2 size={15} aria-hidden />} Import</button>
        </div>
        <p className="text-[13px] text-[#6B6F76]">MP4, MOV, WebM, MP3, WAV or M4A. Dropbox and Google Drive share links also work when the file is shared with anyone who has the link. YouTube and Vimeo page links cannot be imported.</p>
        <p className="flex flex-wrap gap-x-4 gap-y-1"><HowToConnect guide="import-google-drive" label="Google Drive links" /><HowToConnect guide="import-dropbox" label="Dropbox links" /></p>
        {error && <p role="alert" className="text-[14px] text-[#C42A14]">{error}</p>}
      </form>
      <ImportList items={items} onChange={update} />
    </div>
  );
}
