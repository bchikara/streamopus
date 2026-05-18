'use client';

import React, { useState, useRef, useEffect } from 'react';
import { Settings2, Check, ChevronDown } from 'lucide-react';
import { RecordingSettings, QUALITY_PRESETS, UPLOAD_PREFERENCES } from '@/types/recording';

interface RecordingQuickSettingsProps {
  currentSettings: RecordingSettings;
  onSettingsChange: (settings: RecordingSettings) => void;
  className?: string;
}

export function RecordingQuickSettings({
  currentSettings,
  onSettingsChange,
  className = ''
}: RecordingQuickSettingsProps) {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [isOpen]);

  const currentQualityPreset = QUALITY_PRESETS[currentSettings.quality];
  const currentUploadPreference = UPLOAD_PREFERENCES[currentSettings.uploadPreference];

  return (
    <div className={`relative ${className}`} ref={dropdownRef}>
      {/* Trigger Button */}
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-2 px-3 py-2 backdrop-blur-xl bg-white/5 border border-white/10 hover:border-opus-purple-600/30 rounded-lg transition-all"
      >
        <Settings2 className="w-4 h-4 text-opus-purple-600" />
        <span className="text-sm text-white">Quick Settings</span>
        <ChevronDown className={`w-4 h-4 text-white/60 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {/* Dropdown Menu */}
      {isOpen && (
        <div className="absolute top-full right-0 mt-2 w-80 backdrop-blur-2xl bg-gradient-to-br from-opus-dark-900/95 via-[#1a1d2e]/90 to-opus-dark-900/95 border border-white/10 rounded-xl shadow-2xl z-50 overflow-hidden">
          {/* Glassy overlay */}
          <div className="absolute inset-0 bg-gradient-to-br from-white/5 to-transparent pointer-events-none" />

          {/* Recording Quality Section */}
          <div className="relative p-4 border-b border-white/10">
            <div className="text-xs font-semibold text-white/60 mb-3">RECORDING QUALITY</div>
            <div className="space-y-1">
              {(Object.keys(QUALITY_PRESETS) as Array<keyof typeof QUALITY_PRESETS>).map((quality) => {
                const preset = QUALITY_PRESETS[quality];
                const isSelected = currentSettings.quality === quality;

                return (
                  <button
                    key={quality}
                    onClick={() => {
                      onSettingsChange({ ...currentSettings, quality });
                      setIsOpen(false);
                    }}
                    className={`w-full flex items-center justify-between p-3 rounded-xl transition-all backdrop-blur-xl ${
                      isSelected
                        ? 'bg-gradient-to-r from-opus-purple-600/20 to-opus-gold-500/10 border border-opus-purple-600/30 shadow-lg shadow-opus-purple-600/20'
                        : 'bg-white/5 border border-white/10 hover:bg-white/10 text-gray-400 hover:text-white'
                    }`}
                  >
                    <div className="text-left">
                      <div className="text-sm font-medium text-white">{preset.label}</div>
                      <div className="text-xs text-white/40">
                        {preset.width}×{preset.height} @ {preset.frameRate}fps
                      </div>
                    </div>
                    {isSelected && <Check className="w-4 h-4 text-opus-purple-600" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Stream Quality Section */}
          <div className="relative p-4 border-b border-white/10">
            <div className="text-xs font-semibold text-white/60 mb-3">STREAM QUALITY</div>
            <div className="grid grid-cols-3 gap-2">
              {(['1080p', '720p', '480p'] as const).map((streamQuality) => {
                const isSelected = currentSettings.streamQuality === streamQuality;

                return (
                  <button
                    key={streamQuality}
                    onClick={() => {
                      onSettingsChange({ ...currentSettings, streamQuality });
                    }}
                    className={`p-3 rounded-xl text-center transition-all backdrop-blur-xl ${
                      isSelected
                        ? 'bg-gradient-to-r from-opus-purple-600/20 to-opus-gold-500/10 text-white border border-opus-purple-600/30 shadow-lg shadow-opus-purple-600/20 font-semibold'
                        : 'bg-white/5 border border-white/10 text-gray-400 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <div className="text-sm font-medium">{streamQuality}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Upload Timing Section */}
          <div className="relative p-4">
            <div className="text-xs font-semibold text-white/60 mb-3">UPLOAD TIMING</div>
            <div className="space-y-1">
              {(Object.keys(UPLOAD_PREFERENCES) as Array<keyof typeof UPLOAD_PREFERENCES>).map((pref) => {
                const info = UPLOAD_PREFERENCES[pref];
                const isSelected = currentSettings.uploadPreference === pref;

                return (
                  <button
                    key={pref}
                    onClick={() => {
                      onSettingsChange({ ...currentSettings, uploadPreference: pref });
                      setIsOpen(false);
                    }}
                    className={`w-full flex items-center justify-between p-3 rounded-xl transition-all backdrop-blur-xl ${
                      isSelected
                        ? 'bg-gradient-to-r from-opus-purple-600/20 to-opus-gold-500/10 border border-opus-purple-600/30 shadow-lg shadow-opus-purple-600/20'
                        : 'bg-white/5 border border-white/10 hover:bg-white/10 text-gray-400 hover:text-white'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-left">
                      <span className="text-lg">{info.icon}</span>
                      <div>
                        <div className="text-sm font-medium text-white">{info.label}</div>
                        <div className="text-xs text-white/40">{info.description}</div>
                      </div>
                    </div>
                    {isSelected && <Check className="w-4 h-4 text-opus-purple-600 flex-shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
