'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { api } from '@/lib/api';
import { logger } from '@/lib/logger';
import { PickerError, pickFromDrive, pickFromDropbox, type CloudConfig } from '@/lib/upload/cloudPickers';
import { BTN_SECONDARY } from '../ui';
import type { ImportItem } from './ImportList';

/**
 * Add recordings > Cloud or link: "Google Drive" and "Dropbox" buttons above
 * the link field. Each opens the service's own chooser (several files at
 * once); the picked files are sent to POST /api/imports/cloud and join the
 * import list with their own progress. Pattern from Descript, Kapwing and
 * VEED: a button per cloud next to "paste a link", the provider's picker, then
 * a row per file. A service without keys on the server shows "Not set up"
 * calmly, never an error.
 */

type Source = 'drive' | 'dropbox';

const LABEL: Record<Source, string> = { drive: 'Google Drive', dropbox: 'Dropbox' };

let configCache: Promise<CloudConfig> | null = null;

function loadConfig(): Promise<CloudConfig> {
  configCache ??= (api.get('/api/imports/cloud') as Promise<{ success?: boolean; drive?: CloudConfig['drive']; dropbox?: CloudConfig['dropbox'] }>).then((r) => {
    if (!r.success) { configCache = null; return { drive: null, dropbox: null }; }
    return { drive: r.drive ?? null, dropbox: r.dropbox ?? null };
  });
  return configCache;
}

function Logo({ source }: { source: Source }) {
  if (source === 'drive') {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
        <path d="M8 3h8l6 10.5h-8z" fill="#FFBA00" /><path d="M8 3 2 13.5l4 7 6-10.5z" fill="#0F9D58" /><path d="M6 20.5h12l4-7H10z" fill="#4285F4" />
      </svg>
    );
  }
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden fill="#0061FE">
      <path d="m6 2 6 3.8L6 9.6 0 5.8zM18 2l6 3.8-6 3.8-6-3.8zM0 13.4l6-3.8 6 3.8-6 3.8zM18 9.6l6 3.8-6 3.8-6-3.8zM6 18.4l6-3.8 6 3.8-6 3.8z" />
    </svg>
  );
}

async function pick(source: Source, config: CloudConfig): Promise<{ files: unknown[]; accessToken?: string } | null> {
  if (source === 'drive' && config.drive) {
    const r = await pickFromDrive(config.drive);
    return r ? { files: r.files, accessToken: r.token } : null;
  }
  if (source === 'dropbox' && config.dropbox) {
    const files = await pickFromDropbox(config.dropbox);
    return files ? { files } : null;
  }
  return null;
}

export function CloudImport({ ensureShow, onStarted }: { ensureShow: () => Promise<string | null>; onStarted: (items: ImportItem[]) => void }) {
  const [config, setConfig] = useState<CloudConfig | null>(null);
  const [busy, setBusy] = useState<Source | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    void loadConfig().then((c) => { if (live) setConfig(c); });
    return () => { live = false; };
  }, []);

  const choose = async (source: Source) => {
    if (!config) return;
    setError('');
    setBusy(source);
    try {
      // The picker first, while the click still counts as the person's own (pop-up blockers).
      const picked = await pick(source, config);
      if (!picked) return;
      const projectId = await ensureShow();
      if (!projectId) return;
      const r = (await api.post('/api/imports/cloud', { projectId, source, ...picked })) as { imports?: ImportItem[]; message?: string };
      if (!r.imports) { setError(r.message || 'The import could not start.'); return; }
      onStarted(r.imports);
    } catch (e) {
      if (e instanceof PickerError) { if (e.message) setError(e.message); return; }
      logger.error('Cloud import failed', e);
      setError(`${LABEL[source]} could not open. Try again.`);
    } finally {
      setBusy(null);
    }
  };

  const off = (['drive', 'dropbox'] as const).filter((s) => config && !config[s]);
  return (
    <div className="space-y-2">
      <p className="text-[15px] font-semibold">From your cloud storage</p>
      <div className="flex flex-wrap gap-2">
        {(['drive', 'dropbox'] as const).map((s) => {
          const ready = Boolean(config?.[s]);
          return (
            <button key={s} type="button" data-testid={`cloud-${s}`} data-ready={config ? String(ready) : 'loading'} disabled={!ready || busy !== null} onClick={() => void choose(s)} className={BTN_SECONDARY}>
              {busy === s ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Logo source={s} />} {LABEL[s]}
              {config && !ready && <span className="text-[12px] font-normal text-[#6B6F76]">Not set up</span>}
            </button>
          );
        })}
      </div>
      <p className="text-[13px] text-[#6B6F76]">
        Pick up to 10 video or audio files at once. Cue only sees the files you choose, and nothing stays connected afterwards.
        {off.length > 0 && ` ${off.map((s) => LABEL[s]).join(' and ')} ${off.length === 1 ? 'is' : 'are'} not set up on this server yet.`}
      </p>
      {error && <p role="alert" className="text-[14px] text-[#C42A14]">{error}</p>}
    </div>
  );
}
