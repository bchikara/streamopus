'use client';

import { useState } from 'react';
import { Download, Loader2, Trash2 } from 'lucide-react';
import { BTN_DANGER_SM, FOCUS } from '../ui';
import { deletePackage, downloadPackage, stopLink } from '@/lib/lms/api';
import { isWorking, linkLine, settingsLine, statusLine, type LmsPackage } from '@/lib/lms/view';

/**
 * One package, the export sheet's job-row pattern (GitHub Actions, Vercel):
 * its state in words on the row, the one action that state allows
 * (Download), and for a streamed one the link's end date with Stop link,
 * which asks once in place (Stripe and GitHub's inline confirm for an action
 * that breaks something elsewhere: learners stop being able to play it).
 */

const SMALL = `inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-medium hover:bg-[#F6F7F8] disabled:opacity-50 ${FOCUS}`;
const MAIN = `inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full border-2 border-black bg-[#C7F000] px-3 py-1 text-[13px] font-semibold disabled:opacity-60 ${FOCUS}`;
const ICON = `grid h-8 w-8 shrink-0 place-items-center rounded-full text-[#4A4E55] hover:bg-[#F1F2F4] hover:text-black ${FOCUS}`;

export function LmsPackageRow({ p, onChange, onGone }: { p: LmsPackage; onChange: (p: LmsPackage) => void; onGone: (id: string) => void }) {
  const [asking, setAsking] = useState<'' | 'stop' | 'delete'>('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const run = async (fn: () => Promise<string>) => { setBusy(true); setProblem(await fn()); setBusy(false); };
  const stop = () => run(async () => { const r = await stopLink(p.id); if (!r.ok) return r.message; if (r.pkg) onChange(r.pkg); setAsking(''); return ''; });
  const remove = () => run(async () => { const m = await deletePackage(p.id); if (!m) onGone(p.id); return m; });
  const link = linkLine(p);
  return (
    <li data-testid="lms-package" data-status={p.status} data-mode={p.mode} className="px-3.5 py-3 text-[13px]">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{settingsLine(p)}</p>
          <p data-testid="lms-package-status" className={`leading-snug ${p.status === 'failed' ? 'font-medium text-[#C42A14]' : 'text-[#4A4E55]'}`}>
            {isWorking(p) && <Loader2 size={12} className="mr-1 inline animate-spin" aria-hidden />}{statusLine(p)}
          </p>
        </div>
        {p.status === 'ready' && (
          <button type="button" data-testid="lms-download" disabled={busy} onClick={() => void run(() => downloadPackage(p.id))} className={MAIN} aria-label={`Download ${p.fileName ?? 'the package'}`}>
            <Download size={13} aria-hidden /> Download
          </button>
        )}
        {!isWorking(p) && <button type="button" onClick={() => setAsking('delete')} aria-label="Delete this package" title="Delete" className={ICON}><Trash2 size={14} aria-hidden /></button>}
      </div>
      {link && (
        <p className="mt-1.5 flex flex-wrap items-center gap-2 text-[#4A4E55]">
          <span data-testid="lms-link" className="mr-auto min-w-0">{link}</span>
          {p.stream?.active && asking !== 'stop' && <button type="button" data-testid="lms-stop" onClick={() => setAsking('stop')} className={SMALL}>Stop link</button>}
        </p>
      )}
      {asking && (
        <div role="alertdialog" aria-label={asking === 'stop' ? 'Stop the link' : 'Delete the package'} className="mt-2 flex flex-wrap items-center gap-2 rounded-[12px] bg-[#F6F7F8] px-2.5 py-2">
          <span className="min-w-0 flex-1">{asking === 'stop' ? 'Stop the link? Learners can no longer play this course.' : `Delete this package?${p.mode === 'streamed' && p.stream?.active ? ' Its link stops too.' : ''}`}</span>
          <button type="button" data-testid="lms-confirm" disabled={busy} onClick={() => void (asking === 'stop' ? stop() : remove())} className={BTN_DANGER_SM}>{busy && <Loader2 size={13} className="animate-spin" aria-hidden />} {asking === 'stop' ? 'Stop link' : 'Delete'}</button>
          <button type="button" autoFocus onClick={() => setAsking('')} className={SMALL}>Keep</button>
        </div>
      )}
      {problem && <p role="alert" className="mt-1.5 font-medium text-[#C42A14]">{problem}</p>}
    </li>
  );
}
