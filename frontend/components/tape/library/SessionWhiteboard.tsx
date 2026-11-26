'use client';

import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { api } from '@/lib/api';
import { logger } from '@/lib/logger';
import { BoardView } from '@/components/stage/BoardView';
import type { Page } from '@/lib/stage/whiteboardDoc';
import { downloadPdf, downloadPng } from '@/lib/stage/whiteboardRender';
import { BTN_SECONDARY } from '../ui';

/**
 * The session's whiteboard in the Library (tracker web-whiteboard): every page
 * drawn, view only, each with a PNG download and all of them as one PDF
 * (Zoom saves a meeting's whiteboard to its page the same way). Shows nothing
 * when the session had no whiteboard.
 */
export function SessionWhiteboard({ sessionId, name }: { sessionId: string; name: string }) {
  const [pages, setPages] = useState<Page[]>([]);
  useEffect(() => {
    let alive = true;
    void api.get<unknown>(`/api/sessions/${sessionId}/whiteboard`).then((r) => {
      const list = (r as { pages?: unknown }).pages;
      if (alive && Array.isArray(list)) setPages(list as Page[]);
    }).catch((error: unknown) => logger.warn('Whiteboard not loaded', error));
    return () => { alive = false; };
  }, [sessionId]);

  if (!pages.length) return null;
  const base = `${name.replace(/[^\w -]+/g, '').trim() || 'Session'} whiteboard`;
  const fail = (error: unknown) => logger.warn('Whiteboard download failed', error);
  return (
    <section aria-label="Whiteboard" data-testid="library-whiteboard" className="mt-10">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-3">
        <h3 className="text-[17px] font-medium">Whiteboard <span className="text-[14px] font-normal text-[#6B6F76]">· {pages.length} {pages.length === 1 ? 'page' : 'pages'}</span></h3>
        <button type="button" onClick={() => void downloadPdf(pages, `${base}.pdf`).catch(fail)} className={BTN_SECONDARY} data-testid="library-whiteboard-pdf">
          <Download size={15} aria-hidden /> All pages (PDF)
        </button>
      </div>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {pages.map((page, i) => (
          <li key={page.id} className="overflow-hidden rounded-[16px] border-[1.5px] border-black bg-white">
            <div className="aspect-video border-b border-[#E3E5E8]"><BoardView page={page} label={`Whiteboard page ${i + 1}`} /></div>
            <div className="flex items-center justify-between px-3 py-2">
              <span className="text-[14px]">Page {i + 1}</span>
              <button type="button" onClick={() => void downloadPng(page, `${base} page ${i + 1}.png`).catch(fail)} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`} aria-label={`Download page ${i + 1} as PNG`}>
                <Download size={14} aria-hidden /> PNG
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
