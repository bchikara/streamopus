'use client';

import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { FOCUS } from '@/components/tape/ui';
import { diagnosticLines, type SupportContext } from '@/lib/support/supportContext';

/**
 * What goes with the first message, shown line for line before sending, with
 * a switch to leave it out. Same idea as Zoom's "include log files" box in its
 * problem report, made visible so nobody has to trust a hidden upload.
 */
export function DiagnosticsCard({ context, include, onInclude }: { context: SupportContext; include: boolean; onInclude: (on: boolean) => void }) {
  const [shown, setShown] = useState(false);
  const listId = useId();
  const rows = diagnosticLines(context);
  return (
    <div className="rounded-[14px] bg-[#F6F7F8] px-3 py-2.5 text-[13px]">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-black">Attach diagnostics</p>
          <p className="text-[12px] text-[#4A4E55]">{include ? 'Helps us fix it without asking you twice.' : 'Only your message is sent.'}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={include}
          aria-label="Attach diagnostics"
          onClick={() => onInclude(!include)}
          className={`relative h-6 w-10 shrink-0 rounded-full border-[1.5px] border-black transition-colors ${include ? 'bg-[#C7F000]' : 'bg-white'} ${FOCUS}`}
        >
          <span className={`absolute top-1/2 h-4 w-4 -translate-y-1/2 rounded-full border-[1.5px] border-black bg-white transition-[left] ${include ? 'left-[18px]' : 'left-[2px]'}`} />
        </button>
      </div>
      {include && (
        <>
          <button type="button" aria-expanded={shown} aria-controls={listId} onClick={() => setShown((v) => !v)} className={`mt-1.5 inline-flex items-center gap-1 rounded text-[12px] font-medium text-black underline-offset-2 hover:underline ${FOCUS}`}>
            {shown ? 'Hide' : 'See'} exactly what is attached ({rows.length})
            <ChevronDown size={13} className={shown ? 'rotate-180' : ''} aria-hidden="true" />
          </button>
          {shown && (
            <dl id={listId} className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 rounded-[10px] bg-white px-2.5 py-2 text-[12px]">
              {rows.map((r) => (
                <div key={r.label} className="contents">
                  <dt className="text-[#4A4E55]">{r.label}</dt>
                  <dd className="min-w-0 break-words text-black">{r.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </>
      )}
    </div>
  );
}
