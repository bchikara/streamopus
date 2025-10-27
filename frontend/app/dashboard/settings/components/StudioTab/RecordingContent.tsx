import React from 'react';
import { StudioSettings, RecordingMode, AudioSampleRate, FrameRate } from '../../types';
import { useLanguage } from '@/contexts/LanguageContext';

interface RecordingContentProps {
  settings: StudioSettings;
  updateSettings: (updates: Partial<StudioSettings>) => void;
}

export default function RecordingContent({ settings, updateSettings }: RecordingContentProps) {
  const { t } = useLanguage();

  return (
    <div className="space-y-8">
      {/* Recording Mode */}
      <div>
        <h3 className="text-xl font-bold text-white mb-2 flex items-center gap-2">
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
          </svg>
          {t.settings.studio.recording.recordingMode}
        </h3>
        <p className="text-sm text-gray-400 mb-4">{t.settings.studio.recording.recordingModeDesc}</p>

        <div className="flex gap-4">
          <button
            onClick={() => updateSettings({ recordingMode: 'video-audio' as RecordingMode })}
            className={`flex-1 p-4 rounded-xl border-2 transition-all ${
              settings.recordingMode === 'video-audio'
                ? 'border-opus-purple-500 bg-opus-purple-500/10'
                : 'border-white/10 bg-white/5'
            }`}
          >
            <span className="text-white font-semibold">{t.settings.studio.recording.videoAndAudio}</span>
          </button>
          <button
            onClick={() => updateSettings({ recordingMode: 'audio-only' as RecordingMode })}
            className={`flex-1 p-4 rounded-xl border-2 transition-all ${
              settings.recordingMode === 'audio-only'
                ? 'border-opus-purple-500 bg-opus-purple-500/10'
                : 'border-white/10 bg-white/5'
            }`}
          >
            <span className="text-white font-semibold">{t.settings.studio.recording.audioOnly}</span>
          </button>
        </div>
      </div>

      {/* Audio Settings */}
      <div>
        <h3 className="text-xl font-bold text-white mb-4 flex items-center gap-2">
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
          </svg>
          {t.settings.studio.recording.audio}
        </h3>

        <div className="space-y-4">
          <div className="flex items-center justify-between p-4 glass-card rounded-xl border border-white/10">
            <div>
              <h4 className="text-white font-semibold">{t.settings.studio.recording.autoVolumeControl}</h4>
              <p className="text-sm text-gray-400">{t.settings.studio.recording.autoVolumeDesc}</p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={settings.autoVolumeControl}
                onChange={(e) => updateSettings({ autoVolumeControl: e.target.checked })}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-gray-600 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-opus-purple-500 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-opus-purple-600"></div>
            </label>
          </div>

          <div className="flex items-center justify-between p-4 glass-card rounded-xl border border-white/10">
            <div>
              <h4 className="text-white font-semibold">{t.settings.studio.recording.noiseReduction}</h4>
              <p className="text-sm text-gray-400">{t.settings.studio.recording.noiseReductionDesc}</p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={settings.noiseReduction}
                onChange={(e) => updateSettings({ noiseReduction: e.target.checked })}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-gray-600 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-opus-purple-500 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-gray-600"></div>
            </label>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2">
              {t.settings.studio.recording.audioSampleRate}
              <span className="block text-xs text-gray-500 font-normal">{t.settings.studio.recording.audioSampleRateDesc}</span>
            </label>
            <div className="flex gap-2">
              <button
                onClick={() => updateSettings({ audioSampleRate: '44.1' as AudioSampleRate })}
                className={`px-4 py-2 rounded-xl transition-all ${
                  settings.audioSampleRate === '44.1'
                    ? 'bg-opus-purple-600 text-white'
                    : 'bg-white/5 text-gray-400 border border-white/10'
                }`}
              >
                44.1 kHz
              </button>
              <button
                onClick={() => updateSettings({ audioSampleRate: '48' as AudioSampleRate })}
                className={`px-4 py-2 rounded-xl transition-all flex items-center gap-2 ${
                  settings.audioSampleRate === '48'
                    ? 'bg-opus-purple-600 text-white'
                    : 'bg-white/5 text-gray-400 border border-white/10'
                }`}
              >
                48 kHz
                <span className="text-xs px-1.5 py-0.5 bg-green-600 rounded">✓</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Video Settings */}
      <div>
        <h3 className="text-xl font-bold text-white mb-4 flex items-center gap-2">
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
          </svg>
          {t.settings.studio.recording.video}
        </h3>

        <div className="grid grid-cols-2 gap-4 mb-4">
          <div
            onClick={() => updateSettings({ videoResolution: 'standard' })}
            className={`p-4 rounded-xl border-2 cursor-pointer transition-all ${
              settings.videoResolution === 'standard'
                ? 'border-opus-purple-500 bg-opus-purple-500/10'
                : 'border-white/10 bg-white/5'
            }`}
          >
            <div className="flex items-start justify-between mb-2">
              <span className="text-xs px-2 py-1 bg-opus-purple-600 text-white rounded">{t.settings.studio.recording.recommended}</span>
            </div>
            <h4 className="text-white font-bold mb-1">{t.settings.studio.recording.standardResolution}</h4>
            <ul className="text-sm text-gray-400 space-y-1">
              <li>• {t.settings.studio.recording.standardResolutionDesc}</li>
              <li>• {t.settings.studio.recording.fastUpload}</li>
            </ul>
          </div>

          <div
            onClick={() => updateSettings({ videoResolution: 'advanced' })}
            className={`p-4 rounded-xl border-2 cursor-pointer transition-all ${
              settings.videoResolution === 'advanced'
                ? 'border-opus-purple-500 bg-opus-purple-500/10'
                : 'border-white/10 bg-white/5'
            }`}
          >
            <div className="flex items-start justify-between mb-2">
              <span className="text-xs px-2 py-1 bg-green-600 text-white rounded flex items-center gap-1">
                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>
                PRO
              </span>
            </div>
            <h4 className="text-white font-bold mb-1">{t.settings.studio.recording.advanced}</h4>
            <ul className="text-sm text-gray-400 space-y-1">
              <li>• {t.settings.studio.recording.advancedDesc}</li>
              <li>• {t.settings.studio.recording.longerUpload}</li>
            </ul>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-300 mb-2">
            {t.settings.studio.recording.frameRate}
            <span className="block text-xs text-gray-500 font-normal">{t.settings.studio.recording.frameRateDesc}</span>
          </label>
          <div className="flex items-center gap-2">
            <select
              value={settings.frameRate}
              onChange={(e) => updateSettings({ frameRate: e.target.value as FrameRate })}
              className="px-4 py-2 bg-white/5 border border-white/10 rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-opus-purple-500/50"
            >
              <option value="24">24 FPS</option>
              <option value="30">30 FPS</option>
              <option value="60">60 FPS</option>
            </select>
            <span className="text-sm text-gray-500">{t.settings.studio.recording.recommended}</span>
          </div>
        </div>

        <div className="mt-4 p-4 glass-card rounded-xl border border-white/10">
          <h4 className="text-white font-semibold mb-2">{t.settings.studio.recording.automaticBackups}</h4>
          <p className="text-sm text-gray-400">{t.settings.studio.recording.backupsDesc}</p>
        </div>
      </div>

      {/* Recording Start */}
      <div>
        <h3 className="text-xl font-bold text-white mb-4 flex items-center gap-2">
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          {t.settings.studio.recording.recordingStart}
        </h3>

        <div className="space-y-4">
          <div className="p-4 glass-card rounded-xl border border-white/10">
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-white font-semibold">{t.settings.studio.recording.countdownTimer}</h4>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.countdownTimer}
                  onChange={(e) => updateSettings({ countdownTimer: e.target.checked })}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-gray-600 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-opus-purple-500 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-opus-purple-600"></div>
              </label>
            </div>
            <p className="text-sm text-gray-400">{t.settings.studio.recording.countdownDesc}</p>
          </div>

          <div className="p-4 glass-card rounded-xl border border-white/10">
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-white font-semibold">{t.settings.studio.recording.autoStartRecording}</h4>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.autoStartRecording}
                  onChange={(e) => updateSettings({ autoStartRecording: e.target.checked })}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-gray-600 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-opus-purple-500 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-gray-600"></div>
              </label>
            </div>
            <p className="text-sm text-gray-400">{t.settings.studio.recording.autoStartDesc}</p>
          </div>
        </div>
      </div>

      {/* Pause Uploads */}
      <div>
        <h3 className="text-xl font-bold text-white mb-4 flex items-center gap-2">
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 9v6m4-6v6m7-3a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          {t.settings.studio.recording.pauseUploads}
        </h3>

        <div className="p-4 glass-card rounded-xl border border-white/10">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <h4 className="text-white font-semibold">{t.settings.studio.recording.pauseUploadsTitle}</h4>
              <span className="text-xs px-2 py-0.5 bg-blue-600 rounded">{t.settings.studio.recording.beta}</span>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={settings.pauseUploads}
                onChange={(e) => updateSettings({ pauseUploads: e.target.checked })}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-gray-600 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-opus-purple-500 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-gray-600"></div>
            </label>
          </div>
          <p className="text-sm text-gray-400">{t.settings.studio.recording.pauseUploadsDesc}</p>
        </div>
      </div>
    </div>
  );
}
