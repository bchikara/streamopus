'use client';

import { useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X } from 'lucide-react';
import { Panel } from './Card';

/**
 * Cue Modal — centered dialog over a dimmed backdrop. Closes on Esc / backdrop
 * click. Reduced-motion safe (AnimatePresence opacity only on the backdrop).
 */
export function Modal({
  open, onClose, title, children, footer, maxWidth = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-center justify-center p-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
        >
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.99 }}
            transition={{ duration: 0.25, ease: [0.23, 1, 0.32, 1] }}
            className={`relative w-full ${maxWidth}`}
          >
            <Panel className="p-6">
              {title && (
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="font-display text-xl font-medium tracking-tight text-cue-text">{title}</h2>
                  <button onClick={onClose} aria-label="Close" className="rounded-md p-1 text-cue-muted transition-colors hover:bg-white/5 hover:text-cue-text">
                    <X size={18} />
                  </button>
                </div>
              )}
              {children}
              {footer && <div className="mt-6 flex justify-end gap-3">{footer}</div>}
            </Panel>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
