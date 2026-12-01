'use client';

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { HelpCircle } from 'lucide-react';
import { FOCUS } from '../ui';
import { ConnectGuidePanel } from './ConnectGuidePanel';

/**
 * The quiet "How to connect" link that sits next to a connect button or a
 * stream key field (Stripe Dashboard's "?" beside a setting, Buffer's "how to
 * connect" under each channel). It opens the guide beside the screen; the
 * form stays usable. The panel is portalled to <body>, so the link can sit
 * inside a sentence. `guide` must be an id in lib/help (checked by
 * lib/help/__checks__/connect-guides.check.mjs).
 */
export function HowToConnect({ guide, label = 'How to connect', className = '' }: { guide: string; label?: string; className?: string }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <button
        type="button" onClick={() => setOpen(guide)} aria-haspopup="dialog" data-testid="how-to-connect" data-guide={guide}
        className={`inline-flex items-center gap-1 rounded text-[13px] font-medium text-black underline underline-offset-2 hover:no-underline ${FOCUS} ${className}`}
      >
        <HelpCircle size={14} aria-hidden /> {label}
      </button>
      {open && createPortal(<ConnectGuidePanel guide={open} onClose={() => setOpen(null)} />, document.body)}
    </>
  );
}
