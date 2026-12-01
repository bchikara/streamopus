'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { uploadQueue } from '@/lib/upload/uploadQueue';
import { overallPercent, PENDING } from '@/lib/upload/scheduler';
import { tapeFontVars } from '../fonts';
import { FOCUS, MENU } from '../ui';
import { PausedUploads } from './PausedUploads';
import { UploadRow } from './UploadRow';

/**
 * The upload tray: every file on its way up, in the bottom corner, staying put
 * while you move between pages (Google Drive's and Dropbox's upload panel,
 * Frame.io's upload manager, Riverside's upload progress). A summary line with
 * the overall bar, one row per file with speed, time left, pause / resume /
 * cancel, and uploads paused on an earlier visit with Resume. Collapses to its
 * summary; closes once nothing is going. Mounted by app/dashboard/layout.tsx;
 * reads lib/upload/uploadQueue.
 */

export function UploadTray() {
  const snap = useSyncExternalStore(uploadQueue.subscribe, uploadQueue.get, uploadQueue.get);
  const [collapsed, setCollapsed] = useState(false);
  const [hidePaused, setHidePaused] = useState(false);

  useEffect(() => { void uploadQueue.loadPaused(); }, []);

  const { jobs } = snap;
  const paused = hidePaused ? [] : snap.paused;
  if (!jobs.length && !paused.length) return null;

  const going = jobs.filter((j) => PENDING.has(j.state));
  const waitingOnYou = jobs.filter((j) => j.state === 'paused' || j.state === 'stopped');
  const pct = Math.floor(overallPercent(jobs));
  const title = going.length
    ? `Uploading ${going.length} ${going.length === 1 ? 'file' : 'files'} · ${pct}%`
    : waitingOnYou.length ? `${waitingOnYou.length} ${waitingOnYou.length === 1 ? 'upload' : 'uploads'} paused`
      : jobs.length ? `${jobs.filter((j) => j.state === 'done').length} of ${jobs.length} added` : `${paused.length} ${paused.length === 1 ? 'upload' : 'uploads'} paused`;
  const canClose = !going.length && !waitingOnYou.length;

  return (
    <section aria-label="Uploads" data-testid="upload-tray"
      className={`${tapeFontVars} fixed bottom-[calc(1rem+var(--app-tabs,0px))] right-4 z-[95] w-[min(380px,calc(100vw-32px))] overflow-hidden font-tape text-black antialiased ${MENU} !p-0`}>
      <header className="flex items-center gap-2 px-4 py-3">
        <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold" aria-live="polite">{title}</h2>
        <button type="button" onClick={() => setCollapsed((c) => !c)} aria-label={collapsed ? 'Show uploads' : 'Hide uploads'} aria-expanded={!collapsed}
          className={`grid h-7 w-7 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}>{collapsed ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</button>
        {canClose && (
          <button type="button" onClick={() => { uploadQueue.clearFinished(); setHidePaused(true); }} aria-label="Close uploads"
            className={`grid h-7 w-7 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><X size={16} /></button>
        )}
      </header>
      {going.length > 0 && (
        <div className="mx-4 mb-3 h-1.5 overflow-hidden rounded-full bg-[#E3E5E8]" role="progressbar" aria-label="All uploads" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-[#C7F000] transition-[width]" style={{ width: `${pct}%` }} />
        </div>
      )}
      {!collapsed && (
        <>
          {jobs.length > 0 && (
            <ul className="max-h-[320px] divide-y divide-[#E3E5E8] overflow-y-auto border-t border-[#E3E5E8]" aria-label="Files uploading">
              {jobs.map((j) => (
                <UploadRow key={j.id} job={j} onPause={() => uploadQueue.pause(j.id)} onResume={() => uploadQueue.resume(j.id)} onCancel={() => void uploadQueue.cancel(j.id)} />
              ))}
            </ul>
          )}
          <PausedUploads paused={paused} />
          {going.length > 0 && <p className="border-t border-[#E3E5E8] px-4 py-2 text-[12px] text-[#6B6F76]">Keep this tab open. You can move around Cue meanwhile.</p>}
        </>
      )}
    </section>
  );
}
