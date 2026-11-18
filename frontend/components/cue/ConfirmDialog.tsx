'use client';

import { useCallback, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Modal } from './Modal';
import { BTN_PRIMARY, BTN_SECONDARY, FOCUS } from '@/components/tape/ui';

/** Destructive confirm: red is kept for real danger (owner rule). */
const BTN_DANGER = `inline-flex items-center justify-center gap-2 rounded-full border-2 border-black bg-[#FF3B1F] px-5 py-2.5 text-[15px] font-semibold text-white shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[2px] active:shadow-[0_2px_0_0_#000] ${FOCUS}`;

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
            className={BTN_SECONDARY}
          >
            {options?.cancelLabel ?? 'Cancel'}
          </button>
          <button
            onClick={() => settle(true)}
            className={danger ? BTN_DANGER : BTN_PRIMARY}
          >
            {options?.confirmLabel ?? 'Confirm'}
          </button>
        </>
      }
    >
      {options?.body && (
        <div className="flex items-start gap-3">
          {danger && (
            <span className="grid h-9 w-9 flex-shrink-0 place-items-center rounded-full bg-[#FFF1EE] text-[#C42A14]">
              <AlertTriangle size={17} />
            </span>
          )}
          <p className="min-w-0 text-[14px] leading-relaxed text-[#4A4E55]">{options.body}</p>
        </div>
      )}
    </Modal>
  );

  return { confirm, dialog };
}
