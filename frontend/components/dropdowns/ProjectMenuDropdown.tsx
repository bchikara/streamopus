'use client';

import React, { useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Link2, Pencil, Trash2, type LucideIcon } from 'lucide-react';

interface ProjectMenuDropdownProps {
  isOpen: boolean;
  onClose: () => void;
  onCopyShareLink: () => void;
  onRename: () => void;
  onRemove: () => void;
}

export default function ProjectMenuDropdown({
  isOpen,
  onClose,
  onCopyShareLink,
  onRename,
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

  const run = (fn: () => void) => () => { fn(); onClose(); };

  const Item = ({ icon: Icon, label, onClick, danger }: { icon: LucideIcon; label: string; onClick: () => void; danger?: boolean }) => (
    <button
      onClick={run(onClick)}
      className={`flex w-full items-center gap-3 px-4 py-2.5 text-sm font-medium transition-colors ${
        danger
          ? 'text-cue-danger hover:bg-cue-danger/10'
          : 'text-cue-muted hover:bg-white/[0.06] hover:text-cue-text'
      }`}
    >
      <Icon size={16} strokeWidth={1.75} className="flex-shrink-0" />
      <span>{label}</span>
    </button>
  );

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-40"
            onClick={onClose}
          />

          <motion.div
            ref={dropdownRef}
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="absolute top-full right-0 mt-2 w-52 bg-cue-overlay border border-white/10 rounded-cue-lg shadow-cue-panel overflow-hidden z-50"
          >
            <div className="py-1.5">
              <Item icon={Link2} label="Copy link" onClick={onCopyShareLink} />
              <Item icon={Pencil} label="Rename" onClick={onRename} />
              <div className="my-1.5 h-px bg-white/[0.06]" />
              <Item icon={Trash2} label="Delete" onClick={onRemove} danger />
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
