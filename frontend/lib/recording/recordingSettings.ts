/**
 * Recording Settings Persistence
 *
 * Utilities to save/load user's recording preferences to localStorage
 * Each participant can configure their own quality settings
 */

import { RecordingSettings, DEFAULT_RECORDING_SETTINGS } from '@/types/recording';

const STORAGE_KEY = 'opus_recording_settings';

/**
 * Save recording settings to localStorage
 */
export function saveRecordingSettings(settings: RecordingSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    console.log('[RecordingSettings] Settings saved:', settings);
  } catch (error) {
    console.error('[RecordingSettings] Failed to save settings:', error);
  }
}

/**
 * Load recording settings from localStorage
 * Returns default settings if none exist
 */
export function loadRecordingSettings(): RecordingSettings {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const settings = JSON.parse(stored) as RecordingSettings;
      console.log('[RecordingSettings] Settings loaded:', settings);
      return settings;
    }
  } catch (error) {
    console.error('[RecordingSettings] Failed to load settings:', error);
  }

  console.log('[RecordingSettings] Using default settings');
  return DEFAULT_RECORDING_SETTINGS;
}

/**
 * Clear recording settings from localStorage
 */
export function clearRecordingSettings(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
    console.log('[RecordingSettings] Settings cleared');
  } catch (error) {
    console.error('[RecordingSettings] Failed to clear settings:', error);
  }
}
