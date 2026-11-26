'use client';

import { useState } from 'react';
import { X } from 'lucide-react';
import { FOCUS } from '@/components/tape/ui';
import type { HealthAlert } from '@/lib/studio/streamHealth';

/**
 * One calm line at the top of the stage when a stream health alert turns on
 * while the Health panel is closed (Meet's "Your connection is unstable" and
 * StreamYard's destination notice: a short line, never a modal). Red only for
 * a destination that really failed. Dismissed lines stay away until another
 * alert turns on.
 */

const keyOf = (a: HealthAlert) => `${a.kind}:${a.since}`;

export function HealthNotice({ alerts, onOpen }: { alerts: ReadonlyArray<HealthAlert>; onOpen: () => void }) {
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const shown = [...alerts].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'fail' ? -1 : 1)).find((a) => !dismissed.has(keyOf(a)));
  if (!shown) return null;
  const fail = shown.severity === 'fail';
  return (
    <div role="status" className="pointer-events-auto absolute left-1/2 top-3 z-20 flex max-w-[min(560px,calc(100%-24px))] -translate-x-1/2 items-center gap-2 rounded-full border-[1.5px] border-black bg-white py-1.5 pl-4 pr-1.5 text-[14px] shadow-[0_3px_0_0_#000]">
      <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${fail ? 'bg-[#FF3B1F]' : 'bg-[#F2B544]'}`} />
      <span className={`min-w-0 truncate ${fail ? 'text-[#C42A14]' : 'text-black'}`}>{shown.text}</span>
      <button type="button" onClick={onOpen} className={`shrink-0 rounded-full px-3 py-1 text-[13px] font-medium underline-offset-2 hover:underline ${FOCUS}`}>Health</button>
      <button type="button" aria-label="Dismiss" onClick={() => setDismissed((s) => new Set([...s, keyOf(shown)]))} className={`grid h-7 w-7 shrink-0 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}>
        <X size={14} aria-hidden />
      </button>
    </div>
  );
}
