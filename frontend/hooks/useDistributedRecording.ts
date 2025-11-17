/**
 * Distributed Recording Hook
 *
 * Connects WebSocket recording signals from ResilientStudioContext
 * to actual MediaRecorder control in RecordingContext.
 *
 * Architecture:
 * 1. Host clicks "Start Recording" → WebSocket signal to all participants
 * 2. Each participant's browser receives 'recording-started' signal
 * 3. This hook triggers RecordingContext.startRecording() with user's settings
 * 4. Each participant records THEIR streams locally with THEIR quality settings
 *
 * Following Riverside.fm pattern: distributed client-side recording
 */

'use client';

import { useEffect, useRef, useState } from 'react';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { useRecording, RecordingQualitySettings } from '@/contexts/RecordingContext';
import { RecordingSettings, QUALITY_PRESETS } from '@/types/recording';
import { loadRecordingSettings, saveRecordingSettings } from '@/lib/recording/recordingSettings';
import { useToast } from '@/contexts/ToastContext'; // 🔧 FIX: Import toast for error notifications

export function useDistributedRecording() {
  // WebSocket signaling (host-controlled)
  const {
    isRecording: hostIsRecording,
    participants,
    localStream,
    isScreenSharing,
    localScreenStream, // 🔧 FIX: Get local screen stream for recording
  } = useResilientStudio();

  // MediaRecorder control (local)
  const {
    startRecording,
    stopRecording,
    isRecording: localIsRecording,
    updateQualitySettings,
    setUploadTiming,
  } = useRecording();

  // Toast notifications (🔧 FIX: For user feedback on errors)
  const { showToast } = useToast();

  // User's settings (persisted in localStorage)
  const [settings, setSettings] = useState<RecordingSettings>(loadRecordingSettings());
  const [isInitialized, setIsInitialized] = useState(false);

  // Refs to track recording state and avoid duplicate starts/stops
  const isRecordingRef = useRef(false);
  const settingsRef = useRef(settings);

  // Update settings ref when settings change
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  /**
   * Initialize recording settings on mount
   */
  useEffect(() => {
    console.log('[useDistributedRecording] Initializing with settings:', settings);

    // Map simplified settings to RecordingContext quality settings
    const qualitySettings: RecordingQualitySettings = {
      videoQuality: settings.quality,
      streamingQuality: settings.streamQuality,
      audioQuality: 'high', // Default to high quality audio
      noiseReduction: true,
      autoVolume: true,
    };

    updateQualitySettings(qualitySettings);
    setUploadTiming(settings.uploadPreference === 'manual' ? 'after' : settings.uploadPreference);
    setIsInitialized(true);
  }, []); // Only run once on mount

  /**
   * Handle setting changes from modal
   */
  const handleSettingsChange = (newSettings: RecordingSettings) => {
    console.log('[useDistributedRecording] Settings updated:', newSettings);
    setSettings(newSettings);
    saveRecordingSettings(newSettings);

    // Update RecordingContext quality settings
    const qualitySettings: RecordingQualitySettings = {
      videoQuality: newSettings.quality,
      streamingQuality: newSettings.streamQuality,
      audioQuality: 'high',
      noiseReduction: true,
      autoVolume: true,
    };

    updateQualitySettings(qualitySettings);
    setUploadTiming(newSettings.uploadPreference === 'manual' ? 'after' : newSettings.uploadPreference);
  };

  /**
   * ❌ DISABLED: Recording control now handled by ResilientStudioContext
   *
   * This hook previously connected WebSocket signal to MediaRecorder, but it was
   * causing conflicts with the V3 distributed recording fix in ResilientStudioContext.
   *
   * The issue was that this hook would call startRecording() WITHOUT shared recording ID
   * and quality settings, overwriting the proper call from ResilientStudioContext.
   *
   * Recording control flow now:
   * 1. Host clicks "Start Recording" → HostView emits socket event with recording ID
   * 2. Backend broadcasts to all participants with recording ID + quality
   * 3. ResilientStudioContext receives broadcast → calls startRecording(streams, recordingId, quality)
   *
   * This hook is now ONLY used for settings management.
   */
  // useEffect(() => {
  //   // DISABLED - See comment above
  // }, [hostIsRecording, isInitialized, participants, localStream, isScreenSharing, localScreenStream, startRecording, stopRecording]);

  /**
   * Get estimated file size based on quality and duration
   */
  const getEstimatedSize = (durationMinutes: number): string => {
    const config = QUALITY_PRESETS[settings.quality];
    const bytesPerSecond = (config.videoBitsPerSecond + config.audioBitsPerSecond) / 8;
    const totalBytes = bytesPerSecond * durationMinutes * 60;
    const megabytes = totalBytes / (1024 * 1024);

    if (megabytes > 1024) {
      return `~${(megabytes / 1024).toFixed(1)} GB`;
    }
    return `~${megabytes.toFixed(0)} MB`;
  };

  return {
    settings,
    updateSettings: handleSettingsChange,
    isRecording: hostIsRecording,
    localIsRecording: isRecordingRef.current,
    getEstimatedSize,
  };
}
