'use client';

import { Download, Loader2 } from 'lucide-react';
import { sizeText, type ExportView } from '@/lib/edit/exports';
import { FOCUS } from '../../ui';

/**
 * What comes with a timeline export, under its row: the media list (a download link per original file, good
 * for 7 days) and, when "Download media too" was picked, each original under the name the timeline uses.
 * Saved into one folder with the timeline, every clip links by name. Same list style as separate tracks.
 */

const SMALL = `inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-medium hover:bg-[#F6F7F8] disabled:opacity-50 ${FOCUS}`;

export function TimelineFiles({ e, busy, onSave }: { e: ExportView; busy: number; onSave: (index: number) => void }) {
  const rest = (e.files ?? []).map((f, index) => ({ ...f, index })).slice(1);
  return (
    <div className="mt-2 space-y-1.5">
      <p data-testid="export-timeline-note" className="text-[12px] leading-snug text-[#4A4E55]">
        {e.withMedia ? 'Save the timeline and every file below into one folder, then import the timeline.' : 'The media list has a download link for each original file, good for 7 days. Save them next to the timeline, then import it.'}
      </p>
      <ul aria-label="Files with the timeline" className="tape-list divide-y divide-[#E3E5E8] rounded-[12px] border border-[#E3E5E8]">
        {rest.map((f) => (
          <li key={f.index} data-testid="export-timeline-file" className="flex items-center gap-2 px-2.5 py-1.5 text-[13px]">
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium" title={f.name}>{f.index === 1 ? 'Media list' : f.name}</span>
              <span className="block truncate text-[12px] text-[#6B6F76]">{f.index === 1 ? f.name : sizeText(f.sizeBytes)}</span>
            </span>
            <button type="button" onClick={() => onSave(f.index)} disabled={busy >= 0} aria-label={`Download ${f.name}`} className={SMALL}>
              {busy === f.index ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Download size={13} aria-hidden />} Download
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
