'use client';

import { useCallback, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Modal } from './Modal';

/**
 * Designed replacement for `window.confirm`.
 *
 * Native confirm is a browser-chrome dialog that blocks the JS thread — during a
 * live call that means media callbacks stall while it's open, and it looks like
 * a different application. Same class of problem as `alert` (see
 * docs/STUDIO_DESIGN_IMPROVEMENTS.md D-15).
 *
 * Usage mirrors confirm's ergonomics so call sites stay one-liners:
 *
 *   const { confirm, dialog } = useConfirm();
 *   ...
 *   onClick={async () => { if (await confirm({ title: 'End session?' })) end(); }}
 *   ...
 *   return <>{dialog}</>;
 */

interface ConfirmOptions {
  title: string;
  /** One line on the actual blast radius. Say it once. */
  body?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** 'danger' for irreversible/destructive; 'neutral' for a plain choice. */
  tone?: 'danger' | 'neutral';
}

export function useConfirm() {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const resolveRef = useRef<((ok: boolean) => void) | null>(null);

  const confirm = useCallback((opts: ConfirmOptions) => {
    setOptions(opts);
    return new Promise<boolean>((resolve) => {
      resolveRef.current = resolve;
    });
  }, []);

  const settle = useCallback((ok: boolean) => {
    resolveRef.current?.(ok);
    resolveRef.current = null;
    setOptions(null);
  }, []);

  const danger = options?.tone !== 'neutral';

  const dialog = (
    <Modal
      open={options !== null}
      onClose={() => settle(false)}
      role="alertdialog"
      title={options?.title ?? ''}
      maxWidth="max-w-sm"
      footer={
        <>
          <button
            onClick={() => settle(false)}
            className="rounded-cue border border-white/[0.08] px-4 py-2.5 text-sm font-medium text-cue-muted transition-colors hover:bg-white/[0.06] hover:text-cue-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
          >
            {options?.cancelLabel ?? 'Cancel'}
          </button>
          <button
            onClick={() => settle(true)}
            className={
              danger
                ? 'rounded-cue bg-cue-danger px-4 py-2.5 text-sm font-semibold text-cue-ink transition-[filter] hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-danger/50'
                : 'rounded-cue bg-cue-lime px-4 py-2.5 text-sm font-semibold text-cue-ink transition-[filter] hover:brightness-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50'
            }
          >
            {options?.confirmLabel ?? 'Confirm'}
          </button>
        </>
      }
    >
      {options?.body && (
        <div className="flex items-start gap-3">
          {danger && (
            <span className="grid h-9 w-9 flex-shrink-0 place-items-center rounded-cue bg-cue-danger/15 text-cue-danger">
              <AlertTriangle size={17} />
            </span>
          )}
          <p className="min-w-0 text-sm leading-relaxed text-cue-muted">{options.body}</p>
        </div>
      )}
    </Modal>
  );

  return { confirm, dialog };
}
