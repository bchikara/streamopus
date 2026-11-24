'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { Check, Upload } from 'lucide-react';
import type { EditSource } from '@/lib/edit/api';
import { leadProgress, percent } from '@/lib/edit/exports';
import { BTN_PRIMARY_SM } from '../../ui';
import type { EditStore } from '../useEditDoc';
import type { ExportWhere } from './ExportForm';
import { ExportSheet } from './ExportSheet';
import { useExports } from './useExports';

/**
 * The editor's Export button (the main action of the top bar, top right as in
 * Descript, Riverside and CapCut) and the sheet it opens. While something is
 * rendering the button carries the progress, and a tick once one has finished
 * and has not been looked at yet (Final Cut's background-tasks ring, the
 * browser's downloads button): the person keeps editing and still knows.
 * `?export=1` in the address opens the sheet (the Library links here).
 */

export function ExportButton({ source, store, where }: { source: EditSource; store: EditStore; where?: () => ExportWhere }) {
  const { id } = useParams<{ id: string }>();
  const [open, setOpen] = useState(false);
  // The playhead and the selection as they were when the sheet opened: a still and a part are of what was on screen.
  const [at, setAt] = useState<ExportWhere | undefined>(undefined);
  const latest = useRef(where);
  useEffect(() => { latest.current = where; }, [where]);
  useEffect(() => { if (open) setAt(latest.current?.()); }, [open]);
  const exports = useExports(id, store, open);
  useEffect(() => { if (new URLSearchParams(window.location.search).get('export') === '1') setOpen(true); }, []);
  const close = useCallback(() => setOpen(false), []);
  const pct = percent(leadProgress(exports.list ?? []));
  const says = exports.badge === 'working' ? `Export. Rendering, ${pct}% done` : exports.badge === 'done' ? 'Export. One is ready to download' : 'Export';
  return (
    <>
      <button type="button" data-testid="export-open" data-badge={exports.badge ?? ''} onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open} aria-label={says} title={says} className={`${BTN_PRIMARY_SM} mr-1 !py-1`}>
        {exports.badge === 'working' ? (
          <span className="grid h-[18px] min-w-[34px] place-items-center rounded-full bg-black px-1.5 text-[11px] font-semibold tabular-nums text-white" aria-hidden>{pct}%</span>
        ) : exports.badge === 'done' ? (
          <span className="grid h-[18px] w-[18px] place-items-center rounded-full bg-black text-[#C7F000]" aria-hidden><Check size={12} strokeWidth={3} /></span>
        ) : <Upload size={15} aria-hidden />}
        Export
      </button>
      <p role="status" aria-live="polite" className="sr-only">{exports.news}</p>
      {open && <ExportSheet source={source} store={store} exports={exports} onClose={close} where={at} />}
    </>
  );
}
