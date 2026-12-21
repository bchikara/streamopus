'use client';

import { useEffect, useRef, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import type { EditSource } from '@/lib/edit/api';
import { BTN_SECONDARY, DIALOG, FOCUS, LIST_CARD } from '../../ui';
import type { EditStore } from '../useEditDoc';
import { ExportForm, type ExportWhere } from './ExportForm';
import { ExportRow } from './ExportRow';
import type { Exports } from './useExports';
import { SendForReview } from './SendForReview';

/**
 * The export sheet: what to make at the top, everything made from this edit
 * under it. Descript's Publish panel and Riverside's export drawer open from
 * the same top-right button and keep the finished files in the same place;
 * rendering carries on with the sheet closed (Final Cut's background tasks),
 * so closing it is always safe and the editor is never blocked by a render.
 */

const CAN_FOCUS = 'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

function List({ source, exports }: { source: EditSource; exports: Exports }) {
  const { list, failed } = exports;
  if (list === null && failed) {
    return (
      <div className="rounded-[14px] bg-[#F6F7F8] px-3.5 py-3 text-[13px]">
        <p role="alert">Your exports did not load. Anything already rendering carries on.</p>
        <button type="button" onClick={() => void exports.refresh()} className={`${BTN_SECONDARY} mt-2 px-3 py-1 text-[13px]`}>Try again</button>
      </div>
    );
  }
  if (list === null) return <div className="h-16 animate-pulse rounded-[20px] bg-[#F6F7F8]" aria-busy="true" aria-label="Loading your exports" />;
  if (list.length === 0) return <p data-testid="export-empty" className="rounded-[14px] bg-[#F6F7F8] px-3.5 py-3 text-[13px] text-[#4A4E55]">Nothing exported yet. What you make appears here and stays until you delete it.</p>;
  return (
    <ul aria-label="Exports of this edit" className={LIST_CARD}>
      {list.map((e) => <ExportRow key={e.id} e={e} saved={exports.saved} people={source.people} exports={exports} />)}
    </ul>
  );
}

export function ExportSheet({ source, store, exports, onClose, where }: { source: EditSource; store: EditStore; exports: Exports; onClose: () => void; where?: ExportWhere }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    return () => before?.focus?.();
  }, []);
  // A button that goes away while it has focus (Cancel, once cancelled) leaves focus on the page behind:
  // bring it back, and until then keep keys from the editor's shortcuts (Delete would cut the edit).
  useEffect(() => {
    const guard = (e: globalThis.KeyboardEvent) => {
      if (box.current?.contains(e.target as Node)) return;
      e.stopPropagation();
      if (e.key === 'Escape') onClose(); else box.current?.focus();
    };
    const back = () => window.requestAnimationFrame(() => { if (box.current && !box.current.contains(document.activeElement)) box.current.focus(); });
    const el = box.current;
    window.addEventListener('keydown', guard, true);
    el?.addEventListener('focusout', back);
    return () => { window.removeEventListener('keydown', guard, true); el?.removeEventListener('focusout', back); };
  }, [onClose]);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
    if (e.key !== 'Tab' || !box.current) return;
    const all = Array.from(box.current.querySelectorAll<HTMLElement>(CAN_FOCUS));
    const first = all[0];
    const last = all[all.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
  };
  return (
    <div className="fixed inset-0 z-50 bg-black/20" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby="export-title" tabIndex={-1} onKeyDown={onKey} className={`${DIALOG} outline-none absolute bottom-4 right-3 top-14 flex w-[468px] max-w-[calc(100vw-24px)] flex-col overflow-hidden`}>
        <div className="flex shrink-0 items-center justify-between border-b border-[#E3E5E8] py-3 pl-5 pr-3">
          <h2 id="export-title" className="font-tape-display text-[22px] font-medium tracking-[-0.02em]">Export</h2>
          <button ref={close} type="button" onClick={onClose} aria-label="Close" className={`grid h-9 w-9 place-items-center rounded-[10px] hover:bg-[#F1F2F4] ${FOCUS}`}><X size={18} aria-hidden /></button>
        </div>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {!where && <SendForReview editId={exports.editId} store={store} exports={exports} />}
          <ExportForm key={where ? 'where' : 'none'} source={source} store={store} exports={exports} where={where} />
          <section aria-label="Exports of this edit" className="space-y-2">
            <h3 className="text-[13px] font-semibold">Made from this edit</h3>
            <List source={source} exports={exports} />
          </section>
        </div>
      </div>
    </div>
  );
}
