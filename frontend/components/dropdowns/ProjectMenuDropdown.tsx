'use client';

import React, { useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

interface ProjectMenuDropdownProps {
  isOpen: boolean;
  onClose: () => void;
  onCopyShareLink: () => void;
  onRemove: () => void;
}

export default function ProjectMenuDropdown({
  isOpen,
  onClose,
  onCopyShareLink,
  onRemove,
}: ProjectMenuDropdownProps) {
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        onClose();
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen, onClose]);

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-40"
            onClick={onClose}
          />

          {/* Dropdown */}
          <motion.div
            ref={dropdownRef}
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="absolute top-full right-0 mt-2 w-56 bg-cue-overlay border border-white/10 rounded-cue-lg shadow-cue-panel overflow-hidden z-50"
          >
          <div className="py-2">
            <button
              onClick={() => {
                onCopyShareLink();
                onClose();
              }}
              className="w-full flex items-center gap-3 px-4 py-3 text-cue-muted hover:bg-white/[0.06] hover:text-cue-text transition-colors"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
              </svg>
              <span className="font-medium">Copy share link</span>
            </button>

            <button
              onClick={() => {
                onRemove();
                onClose();
              }}
              className="w-full flex items-center gap-3 px-4 py-3 text-cue-danger hover:bg-cue-danger/10 transition-colors"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
              <span className="font-medium">Remove</span>
            </button>
          </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
