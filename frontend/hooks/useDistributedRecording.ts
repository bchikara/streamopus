'use client';

import { useEffect, useState } from 'react';

import { useRecording } from '@/contexts/RecordingContext';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { loadRecordingSettings, saveRecordingSettings } from '@/lib/recording/recordingSettings';

import { QUALITY_PRESETS } from '@/types/recording';
import type { RecordingQualitySettings, RecordingSettings } from '@/types/recording';

const HIGH_AUDIO_QUALITY = 'high';

function toQualitySettings(s: RecordingSettings): RecordingQualitySettings {
  return {
    videoQuality: s.quality,
    streamingQuality: s.streamQuality,
    audioQuality: HIGH_AUDIO_QUALITY,
    noiseReduction: true,
    autoVolume: true,
  };
}

function estimateSize(quality: RecordingSettings['quality'], durationMinutes: number): string {
  const config = QUALITY_PRESETS[quality];
  const bytesPerSecond = (config.videoBitsPerSecond + config.audioBitsPerSecond) / 8;
  const megabytes = (bytesPerSecond * durationMinutes * 60) / (1024 * 1024);
  return megabytes > 1024
    ? `~${(megabytes / 1024).toFixed(1)} GB`
    : `~${megabytes.toFixed(0)} MB`;
}

/**
 * Surfaces the user's persisted recording settings to UI panels and keeps the
 * RecordingContext quality settings in sync. Recording lifecycle (start/stop on
 * the wire) is owned by ResilientStudioContext + RecordingContext, not here.
 */
export function useDistributedRecording() {
  const { isRecording: hostIsRecording } = useResilientStudio();
  const { updateQualitySettings, setUploadTiming } = useRecording();

  const [settings, setSettings] = useState<RecordingSettings>(loadRecordingSettings);

  useEffect(() => {
    updateQualitySettings(toQualitySettings(settings));
    setUploadTiming('during');
  }, [settings, updateQualitySettings, setUploadTiming]);

  const updateSettings = (next: RecordingSettings): void => {
    setSettings(next);
    saveRecordingSettings(next);
  };

  return {
    settings,
    updateSettings,
    isRecording: hostIsRecording,
    getEstimatedSize: (durationMinutes: number) => estimateSize(settings.quality, durationMinutes),
  };
}
