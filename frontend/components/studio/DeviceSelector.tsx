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
      {/* Selector Button */}
      <button
        onClick={() => !disabled && setIsOpen(!isOpen)}
        disabled={disabled}
        className={`w-full flex items-center justify-between px-4 py-3.5 bg-white/5 backdrop-blur-xl border border-white/10 hover:bg-white/10 hover:border-white/20 transition-all rounded-xl text-left ${
          disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
        }`}
      >
        <div className="flex items-center gap-3 flex-1 min-w-0">
          <div className={`p-2 rounded-lg ${disabled ? 'bg-red-500/20' : 'bg-white/10'}`}>
            <Icon className={`w-5 h-5 ${disabled ? 'text-red-400' : 'text-gray-300'}`} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-medium text-white truncate">{displayLabel}</div>
          </div>
        </div>
        <ChevronDown
          className={`w-5 h-5 text-gray-400 transition-transform ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>

      {/* Dropdown */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.2 }}
            className="absolute z-50 w-full mt-2 bg-[#1a1f2e]/95 backdrop-blur-2xl rounded-xl shadow-2xl overflow-hidden border border-white/20 max-h-64 overflow-y-auto"
          >
            {devices.length === 0 ? (
              <div className="px-4 py-3 text-sm text-gray-400">
                No {type}s found
              </div>
            ) : (
              devices.map((device) => (
                <button
                  key={device.deviceId}
                  onClick={() => {
                    onSelect(device.deviceId);
                    setIsOpen(false);
                  }}
                  className="w-full flex items-center justify-between px-4 py-3 hover:bg-white/10 transition-colors text-left border-b border-white/5 last:border-0"
                >
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    <Icon className="w-4 h-4 text-gray-400 flex-shrink-0" />
                    <span className="text-sm text-white truncate">{device.label}</span>
                  </div>
                  {selectedDevice === device.deviceId && (
                    <Check className="w-5 h-5 text-opus-purple-400 flex-shrink-0" />
                  )}
                </button>
              ))
            )}

            {/* Help Link */}
            <div className="px-4 py-3 border-t border-white/10 bg-white/5">
              <button className="text-sm text-opus-purple-400 hover:text-opus-purple-300 transition-colors font-medium">
                Don't see your {type}? Get help
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
