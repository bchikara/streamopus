'use client';

import { logger } from '@/lib/logger';

import React, { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import type { MediaSettings } from '@/types/media';
import { parseSavedEffect } from '@/lib/video/cameraEffects';
import { parseCameraLooks } from '@/lib/video/cameraLook';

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

  // Load settings from localStorage on mount. The camera effect is validated
  // (lib/video/cameraEffects.ts parseSavedEffect): a damaged one is dropped, never thrown.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const savedSettings = localStorage.getItem(STORAGE_KEY);
      const parsed: unknown = savedSettings ? JSON.parse(savedSettings) : null;
      if (parsed && typeof parsed === 'object') {
        const saved = parsed as Partial<MediaSettings>;
        setSettings({ ...defaultSettings, ...saved, videoEffect: parseSavedEffect(saved.videoEffect), cameraLooks: parseCameraLooks(saved.cameraLooks) });
      }
    } catch (error) {
      logger.warn('[MediaSettings] saved settings unreadable, using defaults', { error: String(error) });
    }
    setIsHydrated(true);
  }, []);

  // Remembered per device. Storage can be blocked (private mode, policy): then the choice lasts this tab only.
  useEffect(() => {
    if (!isHydrated) return;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch { /* this tab only */ }
  }, [settings, isHydrated]);

  const updateSettings = (newSettings: Partial<MediaSettings>) => {
    setSettings((prev) => ({
      ...prev,
      ...newSettings,
    }));
  };

  const resetSettings = () => {
    setSettings(defaultSettings);
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* nothing was saved */ }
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
