'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { uploadQueue } from '@/lib/upload/uploadQueue';
import { overallPercent, PENDING } from '@/lib/upload/scheduler';
import { tapeFontVars } from '../fonts';
import { useModalOpen } from '@/lib/a11y/useModalOpen';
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
 *
 * While a dialog or sheet is open it shrinks to a small progress pill and
 * drops under the dialog layer (Google Drive's and Dropbox's upload toasts on
 * phones, Material's layer order): it must never cover a dialog's buttons
 * (Add recordings' Done, the review sheet's Keep). It opens again when the
 * dialog closes.
 *
 * On a phone it starts folded to its summary bar (Drive's and Dropbox's mobile
 * upload bar): opened, the file list would cover most of the screen. Pages end
 * above the bar and bottom notices stack above it (`--upload-tray`,
 * app/globals.css), so it never hides the last thing on a page either.
 */

const PHONE = '(max-width: 639.98px)';
const watchPhone = (cb: () => void) => { const m = window.matchMedia(PHONE); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); };
const usePhone = (): boolean => useSyncExternalStore(watchPhone, () => window.matchMedia(PHONE).matches, () => false);

const POSITION = 'fixed bottom-[calc(1rem+var(--app-tabs,0px))] right-4';

export function UploadTray() {
  const snap = useSyncExternalStore(uploadQueue.subscribe, uploadQueue.get, uploadQueue.get);
  const phone = usePhone();
  const [folded, setFolded] = useState<boolean | null>(null);
  const collapsed = folded ?? phone;
  const [hidePaused, setHidePaused] = useState(false);
  const anything = snap.jobs.length > 0 || (!hidePaused && snap.paused.length > 0);
  const modal = useModalOpen(anything);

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

  if (modal) return <TrayPill pct={going.length ? pct : null} title={title} />;

  return (
    <section aria-label="Uploads" data-testid="upload-tray" data-upload-tray={collapsed ? 'bar' : 'open'}
      className={`${tapeFontVars} ${POSITION} z-[95] w-[min(380px,calc(100vw-32px))] overflow-hidden font-tape text-black antialiased ${MENU} !p-0`}>
      <header className="flex items-center gap-2 px-4 py-3">
        <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold" aria-live="polite">{title}</h2>
        <button type="button" onClick={() => setFolded(!collapsed)} aria-label={collapsed ? 'Show uploads' : 'Hide uploads'} aria-expanded={!collapsed}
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

/**
 * The tray while a dialog is open: one small pill under the dialog layer, out of
 * reach of taps and Tab. It keeps the bar's room at the page end, so the page
 * behind the dialog does not jump.
 */
function TrayPill({ pct, title }: { pct: number | null; title: string }) {
  return (
    <section aria-label="Uploads" data-testid="upload-tray" data-compact="" data-upload-tray="bar" inert
      className={`${tapeFontVars} ${POSITION} z-[35] flex max-w-[calc(100vw-32px)] items-center gap-2 rounded-full border-2 border-black bg-white py-1.5 pl-2 pr-3 font-tape text-[13px] font-semibold text-black antialiased shadow-[0_3px_0_0_#000]`}>
      {pct !== null && (
        <span className="h-1.5 w-10 shrink-0 overflow-hidden rounded-full bg-[#E3E5E8]" aria-hidden>
          <span className="block h-full rounded-full bg-[#C7F000]" style={{ width: `${pct}%` }} />
        </span>
      )}
      <span className="truncate">{pct !== null ? `${pct}%` : title}</span>
    </section>
  );
}
