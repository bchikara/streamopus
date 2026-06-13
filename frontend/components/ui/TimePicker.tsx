'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

interface TimePickerProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  onOpenChange?: (isOpen: boolean) => void;
}

export function TimePicker({ value, onChange, placeholder, onOpenChange }: TimePickerProps) {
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

  const timeSlots = useMemo(() => {
    const slots = [];
    for (let hour = 0; hour < 24; hour++) {
      for (let minute = 0; minute < 60; minute += 15) {
        const hour12 = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour;
        const ampm = hour < 12 ? 'AM' : 'PM';
        const timeStr = `${hour12}:${minute.toString().padStart(2, '0')} ${ampm}`;
        const valueStr = `${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}`;
        slots.push({ label: timeStr, value: valueStr });
      }
    }
    return slots;
  }, []);

  const formatDisplayTime = () => {
    if (!value) return placeholder || 'Select time';
    const [hours, minutes] = value.split(':');
    const hour = parseInt(hours);
    const hour12 = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour;
    const ampm = hour < 12 ? 'AM' : 'PM';
    return `${hour12}:${minutes} ${ampm}`;
  };

  return (
    <div ref={dropdownRef} className="w-full">
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className={`w-full text-left bg-transparent outline-none cursor-pointer text-sm ${!value ? 'text-cue-faint' : 'text-cue-text'}`}
      >
        {formatDisplayTime()}
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: -10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.95 }}
            transition={{ duration: 0.15 }}
            className="absolute top-full mt-2 left-0 bg-cue-overlay rounded-cue-lg z-50 border border-white/10 shadow-cue-panel overflow-hidden max-h-[260px] overflow-y-auto w-[160px]"
          >
            {timeSlots.map((slot) => (
              <button
                key={slot.value}
                type="button"
                onClick={() => {
                  onChange(slot.value);
                  setIsOpen(false);
                }}
                className={`w-full px-4 py-2 text-left text-sm transition-colors cursor-pointer hover:bg-white/[0.06] ${
                  value === slot.value ? 'bg-cue-lime/12 text-cue-lime' : 'text-cue-muted'
                }`}
              >
                {slot.label}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
