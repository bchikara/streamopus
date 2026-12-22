'use client';

import React, { createContext, useContext, useState, useCallback, useRef } from 'react';
import Link from 'next/link';
import { AlertTriangle, Check, Info, X } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useModalOpen } from '@/lib/a11y/useModalOpen';

export type ToastType = 'success' | 'error' | 'info' | 'warning';

/**
 * One action after the message: a link for a refusal with a way out ("Choose
 * a plan"), or a button, for Gmail's "Moved to Trash. Undo" (lib/trash/useUndoDelete.ts).
 */
export type ToastAction = { label: string; href: string } | { label: string; onClick: () => void }

export interface Toast {
  id: string;
  type: ToastType;
  message: string;
  duration?: number;
  action?: ToastAction;
}

interface ToastContextType {
  toasts: Toast[];
  showToast: (type: ToastType, message: string, duration?: number, action?: ToastAction) => void;
  removeToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextType | undefined>(undefined);

export const useToast = () => {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return context;
};

/** Two at most: a pile of toasts reads as noise (owner, 2026-11-14). */
const MAX_VISIBLE = 2;

const MARK: Record<ToastType, { bg: string; Icon: typeof Check; label: string }> = {
  success: { bg: 'bg-[#C7F000] text-black', Icon: Check, label: 'Done' },
  error: { bg: 'bg-[#FF3B1F] text-white', Icon: X, label: 'Problem' },
  warning: { bg: 'bg-[#FFB020] text-black', Icon: AlertTriangle, label: 'Heads up' },
  info: { bg: 'bg-black text-white', Icon: Info, label: 'Note' },
};

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const removeToast = useCallback((id: string) => {
    const t = timers.current.get(id); if (t) clearTimeout(t); timers.current.delete(id);
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  }, []);

  const arm = useCallback((id: string, duration: number) => {
    const old = timers.current.get(id); if (old) clearTimeout(old);
    if (duration > 0) timers.current.set(id, setTimeout(() => removeToast(id), duration));
  }, [removeToast]);

  const showToast = useCallback((type: ToastType, message: string, duration?: number, action?: ToastAction) => {
    const ms = duration ?? (type === 'error' ? 6000 : 4000);
    const id = Math.random().toString(36).substring(2, 9);
    setToasts((prev) => {
      // The same message again (a button pressed twice) restarts its timer instead of stacking.
      const same = prev.find((t) => t.type === type && t.message === message);
      if (same) { arm(same.id, ms); return prev; }
      arm(id, ms);
      const next = [...prev, { id, type, message, duration: ms, action }];
      next.slice(0, Math.max(0, next.length - MAX_VISIBLE)).forEach((t) => { const tm = timers.current.get(t.id); if (tm) clearTimeout(tm); timers.current.delete(t.id); });
      return next.slice(-MAX_VISIBLE);
    });
  }, [arm]);

  return (
    <ToastContext.Provider value={{ toasts, showToast, removeToast }}>
      {children}

      <ToastStack toasts={toasts} onClose={removeToast} />
    </ToastContext.Provider>
  );
};

/**
 * Bottom centre (the bottom-right corner belongs to the upload pills), above
 * the phone tab bar, and above the dock in the studio. Toasts sit above dialogs on the layer ladder so an
 * action in a dialog can still confirm; while a dialog or sheet is open they
 * move to the top edge, so they never sit over its buttons on a phone (the
 * dialog's footer is at the bottom of the screen there).
 */
function ToastStack({ toasts, onClose }: { toasts: Toast[]; onClose: (id: string) => void }) {
  const modal = useModalOpen(toasts.length > 0);
  return (
    <div
      role="region"
      aria-live="polite"
      aria-label="Notifications"
      style={{ zIndex: 'var(--z-toast)' }}
      className={`pointer-events-none fixed left-1/2 flex -translate-x-1/2 flex-col items-center gap-2 ${modal ? 'top-[calc(env(safe-area-inset-top)+12px)]' : 'bottom-[calc(1.25rem+var(--app-tabs,0px)+var(--upload-tray,0px))] [.tape-studio_&]:bottom-[calc(112px+env(safe-area-inset-bottom))]'}`}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {toasts.map((toast) => {
          const { bg, Icon, label } = MARK[toast.type];
          const press = toast.action && 'onClick' in toast.action ? toast.action : null;
          return (
            <motion.div
              key={toast.id}
              layout
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
              className="pointer-events-auto"
              role={toast.type === 'error' ? 'alert' : 'status'}
            >
              <div className="flex w-max max-w-[min(440px,calc(100vw-32px))] items-center gap-2.5 rounded-full border-[1.5px] border-black bg-white py-1.5 pl-1.5 pr-2 font-tape text-black shadow-[0_3px_0_0_#000]">
                <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full ${bg}`} role="img" aria-label={label}><Icon size={15} strokeWidth={2.5} /></span>
                <span className="min-w-0 text-[14px] font-medium leading-snug">
                  {toast.message}
                  {toast.action && 'href' in toast.action && <>{' '}<Link href={toast.action.href} target="_blank" rel="noopener" className="whitespace-nowrap font-semibold underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-black">{toast.action.label}</Link></>}
                </span>
                {press && <button type="button" onClick={() => { onClose(toast.id); press.onClick(); }} className="shrink-0 rounded-full bg-black px-3 py-1 text-[13px] font-semibold text-white hover:bg-[#2B2E33] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black">{press.label}</button>}
                <button
                  type="button"
                  onClick={() => onClose(toast.id)}
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-[#4A4E55] transition-colors hover:bg-[#F6F7F8] hover:text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-black"
                  aria-label="Close notification"
                >
                  <X size={14} />
                </button>
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
