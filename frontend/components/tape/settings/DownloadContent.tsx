'use client';

import { useCallback, useEffect, useState } from 'react';
import { Download, Loader2, PackageOpen } from 'lucide-react';
import { BTN_SECONDARY, SEGMENT, SEGMENTED } from '../ui';
import { contentExportApi, type ContentExports, type ContentExportView } from '@/lib/trash/api';
import { exportLine, sizeOf } from '@/lib/trash/view';

/**
 * Settings > Privacy & data > Download all my content (no lock-in). Pattern
 * from Google Takeout and Notion's workspace export: one button, the work
 * runs in the background, the page and an email say when it is ready, the
 * archive is split into parts (Takeout's 2 GB) with files too big for a
 * part offered on their own, and links stop after 7 days. Notion's rule for
 * who: owners export the whole workspace, everyone exports their own work.
 * The page polls only while something is being made; each Download asks the
 * server for a fresh 10-minute link, so no lasting link sits in the page.
 */

const POLL_MS = 5000;

function Downloads({ e }: { e: ContentExportView }) {
  const [error, setError] = useState('');
  const open = async (what: 'parts' | 'links', n: number) => {
    setError('');
    const r = await contentExportApi.link(e.id, what, n);
    if (r.ok) window.location.assign(r.body.url); else setError(r.message);
  };
  return (
    <div className="mt-3 space-y-2">
      <ul className="flex flex-wrap gap-2">
        {e.parts.map((p) => (
          <li key={`p${p.n}`}><button type="button" onClick={() => void open('parts', p.n)} className={BTN_SECONDARY} aria-label={`Download ${p.name}`}><Download size={15} aria-hidden /> {e.parts.length > 1 ? `Part ${p.n}` : 'Download'} <span className="text-[#6B6F76]">{sizeOf(p.sizeBytes)}</span></button></li>
        ))}
      </ul>
      {e.links.length > 0 && (
        <div>
          <p className="text-[14px] text-[#4A4E55]">Too large for a zip, download on their own:</p>
          <ul className="mt-1 space-y-1">
            {e.links.map((l) => (
              <li key={`l${l.n}`}><button type="button" onClick={() => void open('links', l.n)} className="text-left text-[14px] underline underline-offset-2">{l.path.split('/').slice(-3).join(' / ')} ({sizeOf(l.sizeBytes)})</button></li>
            ))}
          </ul>
        </div>
      )}
      {error && <p role="alert" className="text-[14px] text-[#C42A14]">{error}</p>}
    </div>
  );
}

export function DownloadContent() {
  const [data, setData] = useState<ContentExports | null>(null);
  const [scope, setScope] = useState<'mine' | 'workspace'>('mine');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const r = await contentExportApi.list();
    if (r.ok) setData(r.body); else setError(r.message);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const latest = data?.exports[0] ?? null;
  const working = latest?.status === 'queued' || latest?.status === 'building';
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [working, load]);

  const start = async () => {
    setBusy(true); setError('');
    const r = await contentExportApi.start(scope);
    setBusy(false);
    if (r.ok) void load(); else setError(r.message);
  };

  return (
    <div id="download-content" className="space-y-3" data-testid="download-content">
      {data?.workspace.canExport && (
        <div role="radiogroup" aria-label="What to download" className={SEGMENTED}>
          <button type="button" role="radio" aria-checked={scope === 'mine'} onClick={() => setScope('mine')} className={SEGMENT}>What I made</button>
          <button type="button" role="radio" aria-checked={scope === 'workspace'} onClick={() => setScope('workspace')} className={SEGMENT}>All of {data.workspace.name}</button>
        </div>
      )}
      <button type="button" onClick={() => void start()} disabled={busy || working || !data} className={BTN_SECONDARY}>
        {busy || working ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <PackageOpen size={15} aria-hidden />} {working ? 'Preparing…' : 'Download all my content'}
      </button>
      {latest && (
        <div role="status" className="text-[14px] text-[#4A4E55]">
          <p>{latest.scope === 'workspace' ? `All of ${latest.workspace ?? 'the workspace'}: ` : ''}{exportLine(latest)}{latest.status === 'ready' && latest.totals?.missing ? ` ${latest.totals.missing} file${latest.totals.missing === 1 ? ' was' : 's were'} missing from storage; manifest.json lists them.` : ''}</p>
          {latest.status === 'ready' && <Downloads e={latest} />}
        </div>
      )}
      {error && <p role="alert" className="text-[14px] text-[#C42A14]">{error}</p>}
    </div>
  );
}
