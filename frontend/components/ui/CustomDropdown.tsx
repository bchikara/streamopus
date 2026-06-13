'use client';

import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

export type StudioRole = 'guest' | 'audience' | 'producer';

export interface RoleOption {
  value: StudioRole;
  label: string;
  description: string;
}

interface CustomDropdownProps {
  options: RoleOption[];
  value: StudioRole;
  onChange: (value: StudioRole) => void;
  onOpenChange?: (isOpen: boolean) => void;
}

export function CustomDropdown({ options, value, onChange, onOpenChange }: CustomDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    onOpenChange?.(isOpen);
  }, [isOpen, onOpenChange]);

  const selectedOption = options.find(opt => opt.value === value);

  return (
    <div ref={dropdownRef} className="shrink-0">
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="w-full px-3 py-1.5 bg-transparent text-cue-text text-sm outline-none hover:bg-white/5 transition-all cursor-pointer flex items-center justify-between border-0"
      >
        <span>{selectedOption?.label}</span>
        <motion.svg
          animate={{ rotate: isOpen ? 180 : 0 }}
          transition={{ duration: 0.2 }}
          className="w-4 h-4 shrink-0 text-cue-muted ml-2"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </motion.svg>
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: -10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.95 }}
            transition={{ duration: 0.15 }}
            className="absolute top-full mt-2 right-0 w-64 max-w-[calc(100vw-3rem)] max-h-[260px] overflow-y-auto bg-cue-overlay rounded-cue-lg z-50 border border-white/10 shadow-cue-panel"
          >
            {options.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => {
                  onChange(option.value);
                  setIsOpen(false);
                }}
                className={`w-full px-4 py-3 text-left text-sm transition-all cursor-pointer hover:bg-white/10 ${
                  value === option.value ? 'bg-cue-lime/12 text-cue-lime' : 'text-cue-muted'
                }`}
              >
                <div className="font-medium">{option.label}</div>
                <div className="text-xs text-cue-muted mt-0.5 leading-relaxed">{option.description}</div>
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
