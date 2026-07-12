'use client';

import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, Check, Video, Mic, Volume2 } from 'lucide-react';
import { MediaDeviceInfo } from '@/hooks/useMediaDevices';
import { motion, AnimatePresence } from 'framer-motion';

interface DeviceSelectorProps {
  type: 'camera' | 'microphone' | 'speaker';
  devices: MediaDeviceInfo[];
  selectedDevice: string | null;
  onSelect: (deviceId: string) => void;
  disabled?: boolean;
}

export default function DeviceSelector({
  type,
  devices,
  selectedDevice,
  onSelect,
  disabled = false,
}: DeviceSelectorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const icons = {
    camera: Video,
    microphone: Mic,
    speaker: Volume2,
  };

  const Icon = icons[type];

  const selectedDeviceInfo = devices.find((d) => d.deviceId === selectedDevice);
  const displayLabel = selectedDeviceInfo?.label || `Select ${type}`;

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  return (
    <div ref={dropdownRef} className="relative">
      {/* Selector Button — compact h-10, cue-themed to match the lobby fields */}
      <button
        onClick={() => !disabled && setIsOpen(!isOpen)}
        disabled={disabled}
        className={`flex h-10 w-full items-center justify-between gap-2 rounded-cue border border-white/[0.08] bg-cue-raised px-3 text-left transition-colors hover:border-white/[0.16] ${
          disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <Icon className={`h-4 w-4 flex-shrink-0 ${disabled ? 'text-cue-danger' : 'text-cue-muted'}`} strokeWidth={1.75} />
          <span className="truncate text-sm text-cue-text">{displayLabel}</span>
        </div>
        <ChevronDown className={`h-4 w-4 flex-shrink-0 text-cue-faint transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {/* Dropdown */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.15 }}
            className="absolute z-50 mt-2 max-h-64 w-full overflow-y-auto rounded-cue-lg border border-white/10 bg-cue-overlay shadow-cue-panel"
          >
            {devices.length === 0 ? (
              <div className="px-4 py-3 text-sm text-cue-faint">No {type}s found</div>
            ) : (
              devices.map((device) => (
                <button
                  key={device.deviceId}
                  onClick={() => { onSelect(device.deviceId); setIsOpen(false); }}
                  className={`flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-white/[0.06] ${
                    selectedDevice === device.deviceId ? 'text-cue-lime' : 'text-cue-muted'
                  }`}
                >
                  <span className="truncate text-sm">{device.label}</span>
                  {selectedDevice === device.deviceId && <Check className="h-4 w-4 flex-shrink-0 text-cue-lime" />}
                </button>
              ))
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
