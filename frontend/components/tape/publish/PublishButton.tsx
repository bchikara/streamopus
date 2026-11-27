'use client';

import { useState } from 'react';
import { Send } from 'lucide-react';
import { BTN_SECONDARY } from '../ui';
import type { SourceRef } from '@/lib/social/socialApi';
import { PublishComposer } from './PublishComposer';

/** "Publish" next to a finished export or clip: opens the composer for it. */
export function PublishButton({ source, className = BTN_SECONDARY, label = 'Publish' }: { source: SourceRef; className?: string; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" data-testid="publish-open" onClick={() => setOpen(true)} className={className}><Send size={14} aria-hidden /> {label}</button>
      {open && <PublishComposer source={source} open={open} onClose={() => setOpen(false)} />}
    </>
  );
}
