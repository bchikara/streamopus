'use client';

import { logger } from '@/lib/logger';

import React, { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import type { VideoEffect, MediaSettings } from '@/types/media';

// Re-export so existing importers that pull from MediaSettingsContext continue to work
export type { VideoEffect, MediaSettings } from '@/types/media';

interface MediaSettingsContextValue {
  settings: MediaSettings;
  updateSettings: (newSettings: Partial<MediaSettings>) => void;
  resetSettings: () => void;
}

const defaultSettings: MediaSettings = {
  selectedCamera: null,
  selectedMicrophone: null,
  selectedSpeaker: null,
  cameraEnabled: true,
  microphoneEnabled: true,
  usingHeadphones: false,
  videoEffect: null,
  videoQuality: '1080p',
};

const STORAGE_KEY = 'opus_media_settings';

const MediaSettingsContext = createContext<MediaSettingsContextValue>({
  settings: defaultSettings,
  updateSettings: () => {},
  resetSettings: () => {},
});

export const useMediaSettings = () => {
  const context = useContext(MediaSettingsContext);
  if (!context) {
    throw new Error('useMediaSettings must be used within a MediaSettingsProvider');
  }
  return context;
};

interface MediaSettingsProviderProps {
  children: ReactNode;
}

export const MediaSettingsProvider: React.FC<MediaSettingsProviderProps> = ({ children }) => {
  const [settings, setSettings] = useState<MediaSettings>(defaultSettings);
  const [isHydrated, setIsHydrated] = useState(false);

  // Load settings from localStorage on mount
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const savedSettings = localStorage.getItem(STORAGE_KEY);
      if (savedSettings) {
        try {
          const parsed = JSON.parse(savedSettings);
          setSettings({ ...defaultSettings, ...parsed });
        } catch (error) {
          logger.error('❌ [MediaSettings] Failed to parse saved settings:', error);
        }
      }
      setIsHydrated(true);
    }
  }, []);

  // Save settings to localStorage whenever they change
  useEffect(() => {
    if (isHydrated && typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    }
  }, [settings, isHydrated]);

  const updateSettings = (newSettings: Partial<MediaSettings>) => {
    setSettings((prev) => ({
      ...prev,
      ...newSettings,
    }));
  };

  const resetSettings = () => {
    setSettings(defaultSettings);
    if (typeof window !== 'undefined') {
      localStorage.removeItem(STORAGE_KEY);
    }
  };

  return (
    <MediaSettingsContext.Provider
      value={{
        settings,
        updateSettings,
        resetSettings,
      }}
    >
      {children}
    </MediaSettingsContext.Provider>
  );
};