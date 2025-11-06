'use client';

import React, { createContext, useContext, useEffect, useState, ReactNode } from 'react';

export interface VideoEffect {
  type: 'blur' | 'background';
  value: string | null; // blur amount or image URL
}

export interface MediaSettings {
  // Device selections
  selectedCamera: string | null;
  selectedMicrophone: string | null;
  selectedSpeaker: string | null;

  // Device states
  cameraEnabled: boolean;
  microphoneEnabled: boolean;

  // Audio settings
  usingHeadphones: boolean;

  // Background effect (same format as VideoPreview uses)
  videoEffect: VideoEffect | null;

  // Video quality preferences
  videoQuality: '720p' | '1080p' | '4k';
}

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
          console.log('📦 [MediaSettings] Loaded settings from localStorage:', parsed);
          setSettings({ ...defaultSettings, ...parsed });
        } catch (error) {
          console.error('❌ [MediaSettings] Failed to parse saved settings:', error);
        }
      }
      setIsHydrated(true);
    }
  }, []);

  // Save settings to localStorage whenever they change
  useEffect(() => {
    if (isHydrated && typeof window !== 'undefined') {
      console.log('💾 [MediaSettings] Saving settings to localStorage:', settings);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    }
  }, [settings, isHydrated]);

  const updateSettings = (newSettings: Partial<MediaSettings>) => {
    console.log('🔄 [MediaSettings] Updating settings:', newSettings);
    setSettings((prev) => ({
      ...prev,
      ...newSettings,
    }));
  };

  const resetSettings = () => {
    console.log('🔄 [MediaSettings] Resetting settings to defaults');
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
