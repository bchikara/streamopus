'use client';

import React, { createContext, useContext, useState, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

export type ToastType = 'success' | 'error' | 'info' | 'warning';

export interface Toast {
  id: string;
  type: ToastType;
  message: string;
  duration?: number;
}

interface ToastContextType {
  toasts: Toast[];
  showToast: (type: ToastType, message: string, duration?: number) => void;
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

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  }, []);

  const showToast = useCallback((type: ToastType, message: string, duration: number = 5000) => {
    const id = Math.random().toString(36).substring(2, 9);
    const newToast: Toast = { id, type, message, duration };

    setToasts((prev) => [...prev, newToast]);

    // Auto-dismiss after duration
    if (duration > 0) {
      setTimeout(() => {
        setToasts((prev) => prev.filter((toast) => toast.id !== id));
      }, duration);
    }
  }, []);

  // Accent color per status — used for the icon and the left status bar only.
  // The panel itself stays on the design-system surface so toasts read as part
  // of the same UI rather than a separate tinted layer.
  const getAccent = (type: ToastType) => {
    switch (type) {
      case 'success':
        return 'text-cue-lime';
      case 'error':
        return 'text-cue-danger';
      case 'warning':
        return 'text-cue-warn';
      case 'info':
      default:
        return 'text-cue-muted';
    }
  };

  const getAccentBar = (type: ToastType) => {
    switch (type) {
      case 'success':
        return 'bg-cue-lime';
      case 'error':
        return 'bg-cue-danger';
      case 'warning':
        return 'bg-cue-warn';
      case 'info':
      default:
        return 'bg-cue-muted';
    }
  };

  const getIcon = (type: ToastType) => {
    switch (type) {
      case 'success':
        return (
          <svg className="w-6 h-6 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        );
      case 'error':
        return (
          <svg className="w-6 h-6 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        );
      case 'warning':
        return (
          <svg className="w-6 h-6 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
        );
      case 'info':
        return (
          <svg className="w-6 h-6 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        );
    }
  };

  return (
    <ToastContext.Provider value={{ toasts, showToast, removeToast }}>
      {children}

      {/* Toast container — bottom CENTER, deliberately: the bottom-right corner
          is owned by the recording-assurance pills (upload/save), and two
          stacks in one corner overlap. On the layer ladder (globals.css) toasts
          sit above dialogs so an action taken in a modal can still confirm. */}
      <div
        role="region"
        aria-live="polite"
        aria-label="Notifications"
        style={{ zIndex: 'var(--z-toast)' }}
        className="pointer-events-none fixed bottom-4 left-1/2 flex -translate-x-1/2 flex-col items-center gap-3"
      >
        <AnimatePresence mode="popLayout">
          {toasts.map((toast) => (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.96 }}
              transition={{
                type: 'spring',
                stiffness: 300,
                damping: 25,
              }}
              className="pointer-events-auto"
            >
              <div
                className="relative overflow-hidden rounded-cue-lg border border-white/[0.08] bg-cue-surface shadow-cue-panel p-4 pl-5 min-w-[320px] max-w-[420px] flex items-start gap-3"
              >
                {/* Status accent bar */}
                <div className={`absolute inset-y-0 left-0 w-1 ${getAccentBar(toast.type)}`} />

                {/* Icon */}
                <div className={`mt-0.5 ${getAccent(toast.type)}`}>
                  {getIcon(toast.type)}
                </div>

                {/* Message */}
                <div className="flex-1 text-sm font-medium leading-relaxed text-cue-text">
                  {toast.message}
                </div>

                {/* Close Button */}
                <button
                  onClick={() => removeToast(toast.id)}
                  className="flex-shrink-0 ml-2 rounded-cue p-1 text-cue-muted transition-colors hover:bg-white/5 hover:text-cue-text"
                  aria-label="Close notification"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
};
