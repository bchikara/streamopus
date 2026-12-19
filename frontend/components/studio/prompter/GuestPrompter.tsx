'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { ScrollText } from 'lucide-react';
import Teleprompter from '@/components/studio/Teleprompter';
import { FOCUS } from '@/components/tape/ui';
import { usePrompterSync, useSharedScript } from './usePrompterSync';
import type { PrompterLink } from './usePrompterLink';

/**
 * A guest's copy of the host's script, only while the host shares it
 * (server checks every request). It opens by itself the moment it is shared,
 * like a presenter's shared screen in Meet; closing it leaves a small
 * "Script" pill to reopen it. View only follows the host's scrolling; Can
 * control gives the guest their own play and speed. Unsharing closes it.
 */
export function GuestPrompter({ socket, sessionId }: { socket: Socket | null; sessionId: string }) {
  const sync = usePrompterSync({ socket, sessionId });
  const mode = sync.view?.mode ?? null;
  const [open, setOpen] = useState(false);
  const was = useRef<typeof mode>(null);
  useEffect(() => {
    if (mode && mode !== was.current) setOpen(true);
    if (!mode) setOpen(false);
    was.current = mode;
  }, [mode]);
  const html = useSharedScript(sync, mode !== null);
  const { view, viewRef, serverNow } = sync;
  const link = useMemo<PrompterLink | undefined>(() => (mode ? {
    kind: mode === 'view' ? 'follow' : 'free', view, viewRef, serverNow,
    status: mode === 'view' ? 'The host shared their script. It follows their place.' : 'The host shared their script. Scroll it at your own pace.',
  } : undefined), [mode, view, viewRef, serverNow]);
  if (!mode) return null;
  return (
    <>
      {!open && (
        <button type="button" onClick={() => setOpen(true)} data-testid="guest-script-pill"
          className={`fixed left-1/2 top-[64px] z-[60] flex -translate-x-1/2 items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[13px] font-semibold shadow-[0_3px_0_0_#000] ${FOCUS}`}>
          <ScrollText className="h-3.5 w-3.5" aria-hidden="true" /> Host&apos;s script
        </button>
      )}
      <Teleprompter isOpen={open} onClose={() => setOpen(false)} scriptContent={html} link={link} />
    </>
  );
}
