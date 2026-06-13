'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

export interface TimezoneOption {
  value: string;
  label: string;
  offset: string;
}

interface TimezoneDropdownProps {
  value: string;
  onChange: (value: string) => void;
  onOpenChange?: (isOpen: boolean) => void;
}

// Get all timezones with their GMT offsets
export function getAllTimezones(): TimezoneOption[] {
  try {
    const timezones = Intl.supportedValuesOf('timeZone');
    const now = new Date();

    return timezones.map(tz => {
      const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        timeZoneName: 'longOffset',
      });

      const parts = formatter.formatToParts(now);
      const offsetPart = parts.find(part => part.type === 'timeZoneName');
      const offset = offsetPart?.value || 'GMT';

      const cityName = tz.split('/').pop()?.replace(/_/g, ' ') || tz;
      const region = tz.split('/')[0];

      return {
        value: tz,
        label: `${cityName} (${region})`,
        offset: offset,
      };
    }).sort((a, b) => {
      if (a.offset !== b.offset) {
        return a.offset.localeCompare(b.offset);
      }
      return a.label.localeCompare(b.label);
    });
  } catch {
    return [
      { value: 'America/New_York', label: 'New York (America)', offset: 'GMT-05:00' },
      { value: 'America/Chicago', label: 'Chicago (America)', offset: 'GMT-06:00' },
      { value: 'America/Denver', label: 'Denver (America)', offset: 'GMT-07:00' },
      { value: 'America/Los_Angeles', label: 'Los Angeles (America)', offset: 'GMT-08:00' },
      { value: 'Europe/London', label: 'London (Europe)', offset: 'GMT+00:00' },
      { value: 'Europe/Paris', label: 'Paris (Europe)', offset: 'GMT+01:00' },
      { value: 'Asia/Tokyo', label: 'Tokyo (Asia)', offset: 'GMT+09:00' },
      { value: 'Australia/Sydney', label: 'Sydney (Australia)', offset: 'GMT+11:00' },
    ];
  }
}

export function TimezoneDropdown({ value, onChange, onOpenChange }: TimezoneDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const timezones = useMemo(() => getAllTimezones(), []);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setSearchTerm('');
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (dropdownRef.current) {
      if (isOpen) {
        dropdownRef.current.setAttribute('data-open', 'true');
      } else {
        dropdownRef.current.removeAttribute('data-open');
      }
    }
    onOpenChange?.(isOpen);
  }, [isOpen, onOpenChange]);

  useEffect(() => {
    if (isOpen && searchInputRef.current) {
      searchInputRef.current.focus();
    }
  }, [isOpen]);

  const selectedTimezone = timezones.find(tz => tz.value === value) || timezones[0];

  const filteredTimezones = useMemo(() => {
    if (!searchTerm) return timezones;
    const term = searchTerm.toLowerCase();
    return timezones.filter(
      tz =>
        tz.label.toLowerCase().includes(term) ||
        tz.value.toLowerCase().includes(term) ||
        tz.offset.toLowerCase().includes(term)
    );
  }, [timezones, searchTerm]);

  return (
    <div ref={dropdownRef} className="relative w-full z-0 data-[open=true]:z-20">
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="w-full h-11 px-3.5 bg-cue-raised text-cue-text text-sm outline-none hover:bg-white/[0.06] transition-colors cursor-pointer flex items-center justify-between rounded-cue-lg border border-white/[0.08]"
      >
        <span className="truncate">{selectedTimezone.offset} {selectedTimezone.label}</span>
        <motion.svg
          animate={{ rotate: isOpen ? 180 : 0 }}
          transition={{ duration: 0.2 }}
          className="w-4 h-4 shrink-0 text-cue-muted"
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
            className="absolute top-full mt-2 left-0 w-full bg-cue-overlay rounded-cue-lg z-50 border border-white/10 shadow-cue-panel overflow-hidden"
          >
            <div className="p-3 border-b border-white/10">
              <input
                ref={searchInputRef}
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search timezone..."
                className="w-full px-4 py-2 bg-white/5 backdrop-blur-sm text-cue-text text-sm rounded-lg outline-none border border-white/10 focus:border-cue-lime/55 transition-colors"
              />
            </div>

            <div className="max-h-[300px] overflow-y-auto">
              {filteredTimezones.length > 0 ? (
                filteredTimezones.map((tz) => (
                  <button
                    key={tz.value}
                    type="button"
                    onClick={() => {
                      onChange(tz.value);
                      setIsOpen(false);
                      setSearchTerm('');
                    }}
                    className={`w-full px-4 py-3 text-left text-sm transition-all cursor-pointer hover:bg-white/10 ${
                      value === tz.value ? 'bg-cue-lime/12 text-cue-lime' : 'text-cue-muted'
                    }`}
                  >
                    <div className="font-medium">{tz.offset} {tz.label}</div>
                  </button>
                ))
              ) : (
                <div className="px-4 py-8 text-center text-cue-faint text-sm">
                  No timezones found
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
