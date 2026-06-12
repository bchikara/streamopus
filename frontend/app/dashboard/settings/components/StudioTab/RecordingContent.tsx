import React from 'react';
import { Video, Mic, Clock, PauseCircle, Check } from 'lucide-react';
import { Select, Badge } from '@/components/cue';
import { StudioSettings, RecordingMode, AudioSampleRate, FrameRate } from '../../types';
import { useLanguage } from '@/contexts/LanguageContext';
import Toggle from '../Toggle';

interface RecordingContentProps {
  settings: StudioSettings;
  updateSettings: (updates: Partial<StudioSettings>) => void;
}

const segActive = 'border-cue-lime/40 bg-cue-lime/[0.06] text-cue-text';
const segIdle = 'border-white/[0.08] bg-cue-surface text-cue-muted hover:border-white/[0.16] hover:bg-white/[0.06]';

const pillActive = 'bg-cue-lime text-cue-bg';
const pillIdle = 'border border-white/10 bg-white/[0.04] text-cue-muted hover:bg-white/[0.08]';

export default function RecordingContent({ settings, updateSettings }: RecordingContentProps) {
  const { t } = useLanguage();

  return (
    <div className="space-y-8">
      {/* Recording Mode */}
      <div>
        <h3 className="mb-2 flex items-center gap-2 font-display text-lg font-medium tracking-tight text-cue-text">
          <Video size={20} className="text-cue-lime" strokeWidth={1.75} />
          {t.settings.studio.recording.recordingMode}
        </h3>
        <p className="mb-4 text-sm text-cue-muted">{t.settings.studio.recording.recordingModeDesc}</p>

        <div className="flex gap-4">
          <button
            onClick={() => updateSettings({ recordingMode: 'video-audio' as RecordingMode })}
            className={`flex-1 rounded-cue-lg border p-4 font-medium transition-colors ${
              settings.recordingMode === 'video-audio' ? segActive : segIdle
            }`}
          >
            {t.settings.studio.recording.videoAndAudio}
          </button>
          <button
            onClick={() => updateSettings({ recordingMode: 'audio-only' as RecordingMode })}
            className={`flex-1 rounded-cue-lg border p-4 font-medium transition-colors ${
              settings.recordingMode === 'audio-only' ? segActive : segIdle
            }`}
          >
            {t.settings.studio.recording.audioOnly}
          </button>
        </div>
      </div>

      {/* Audio Settings */}
      <div>
        <h3 className="mb-4 flex items-center gap-2 font-display text-lg font-medium tracking-tight text-cue-text">
          <Mic size={20} className="text-cue-lime" strokeWidth={1.75} />
          {t.settings.studio.recording.audio}
        </h3>

        <div className="space-y-4">
          <div className="flex items-center justify-between rounded-cue-lg border border-white/[0.08] bg-cue-surface p-4">
            <div>
              <h4 className="font-medium text-cue-text">{t.settings.studio.recording.autoVolumeControl}</h4>
              <p className="text-sm text-cue-muted">{t.settings.studio.recording.autoVolumeDesc}</p>
            </div>
            <Toggle
              checked={settings.autoVolumeControl}
              onChange={(v) => updateSettings({ autoVolumeControl: v })}
              aria-label={t.settings.studio.recording.autoVolumeControl}
            />
          </div>

          <div className="flex items-center justify-between rounded-cue-lg border border-white/[0.08] bg-cue-surface p-4">
            <div>
              <h4 className="font-medium text-cue-text">{t.settings.studio.recording.noiseReduction}</h4>
              <p className="text-sm text-cue-muted">{t.settings.studio.recording.noiseReductionDesc}</p>
            </div>
            <Toggle
              checked={settings.noiseReduction}
              onChange={(v) => updateSettings({ noiseReduction: v })}
              aria-label={t.settings.studio.recording.noiseReduction}
            />
          </div>

          <div>
            <label className="mb-2 block text-sm font-medium text-cue-muted">
              {t.settings.studio.recording.audioSampleRate}
              <span className="mt-0.5 block text-xs font-normal text-cue-faint">{t.settings.studio.recording.audioSampleRateDesc}</span>
            </label>
            <div className="flex gap-2">
              <button
                onClick={() => updateSettings({ audioSampleRate: '44.1' as AudioSampleRate })}
                className={`rounded-full px-4 py-2 text-sm font-medium transition-colors ${
                  settings.audioSampleRate === '44.1' ? pillActive : pillIdle
                }`}
              >
                44.1 kHz
              </button>
              <button
                onClick={() => updateSettings({ audioSampleRate: '48' as AudioSampleRate })}
                className={`flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition-colors ${
                  settings.audioSampleRate === '48' ? pillActive : pillIdle
                }`}
              >
                48 kHz
                <Check size={14} className={settings.audioSampleRate === '48' ? 'text-cue-bg' : 'text-cue-success'} />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Video Settings */}
      <div>
        <h3 className="mb-4 flex items-center gap-2 font-display text-lg font-medium tracking-tight text-cue-text">
          <Video size={20} className="text-cue-lime" strokeWidth={1.75} />
          {t.settings.studio.recording.video}
        </h3>

        <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div
            onClick={() => updateSettings({ videoResolution: 'standard' })}
            className={`cursor-pointer rounded-cue-lg border p-4 transition-colors ${
              settings.videoResolution === 'standard' ? segActive : segIdle
            }`}
          >
            <div className="mb-2 flex items-start justify-between">
              <Badge tone="lime">{t.settings.studio.recording.recommended}</Badge>
            </div>
            <h4 className="mb-1 font-medium text-cue-text">{t.settings.studio.recording.standardResolution}</h4>
            <ul className="space-y-1 text-sm text-cue-muted">
              <li>• {t.settings.studio.recording.standardResolutionDesc}</li>
              <li>• {t.settings.studio.recording.fastUpload}</li>
            </ul>
          </div>

          <div
            onClick={() => updateSettings({ videoResolution: 'advanced' })}
            className={`cursor-pointer rounded-cue-lg border p-4 transition-colors ${
              settings.videoResolution === 'advanced' ? segActive : segIdle
            }`}
          >
            <div className="mb-2 flex items-start justify-between">
              <Badge tone="success">PRO</Badge>
            </div>
            <h4 className="mb-1 font-medium text-cue-text">{t.settings.studio.recording.advanced}</h4>
            <ul className="space-y-1 text-sm text-cue-muted">
              <li>• {t.settings.studio.recording.advancedDesc}</li>
              <li>• {t.settings.studio.recording.longerUpload}</li>
            </ul>
          </div>
        </div>

        <div>
          <label className="mb-2 block text-sm font-medium text-cue-muted">
            {t.settings.studio.recording.frameRate}
            <span className="mt-0.5 block text-xs font-normal text-cue-faint">{t.settings.studio.recording.frameRateDesc}</span>
          </label>
          <div className="flex items-center gap-2">
            <Select
              value={settings.frameRate}
              onChange={(e) => updateSettings({ frameRate: e.target.value as FrameRate })}
              className="w-auto"
            >
              <option value="24">24 FPS</option>
              <option value="30">30 FPS</option>
              <option value="60">60 FPS</option>
            </Select>
            <span className="text-sm text-cue-faint">{t.settings.studio.recording.recommended}</span>
          </div>
        </div>

        <div className="mt-4 rounded-cue-lg border border-white/[0.08] bg-cue-surface p-4">
          <h4 className="mb-2 font-medium text-cue-text">{t.settings.studio.recording.automaticBackups}</h4>
          <p className="text-sm text-cue-muted">{t.settings.studio.recording.backupsDesc}</p>
        </div>
      </div>

      {/* Recording Start */}
      <div>
        <h3 className="mb-4 flex items-center gap-2 font-display text-lg font-medium tracking-tight text-cue-text">
          <Clock size={20} className="text-cue-lime" strokeWidth={1.75} />
          {t.settings.studio.recording.recordingStart}
        </h3>

        <div className="space-y-4">
          <div className="rounded-cue-lg border border-white/[0.08] bg-cue-surface p-4">
            <div className="mb-2 flex items-center justify-between">
              <h4 className="font-medium text-cue-text">{t.settings.studio.recording.countdownTimer}</h4>
              <Toggle
                checked={settings.countdownTimer}
                onChange={(v) => updateSettings({ countdownTimer: v })}
                aria-label={t.settings.studio.recording.countdownTimer}
              />
            </div>
            <p className="text-sm text-cue-muted">{t.settings.studio.recording.countdownDesc}</p>
          </div>

          <div className="rounded-cue-lg border border-white/[0.08] bg-cue-surface p-4">
            <div className="mb-2 flex items-center justify-between">
              <h4 className="font-medium text-cue-text">{t.settings.studio.recording.autoStartRecording}</h4>
              <Toggle
                checked={settings.autoStartRecording}
                onChange={(v) => updateSettings({ autoStartRecording: v })}
                aria-label={t.settings.studio.recording.autoStartRecording}
              />
            </div>
            <p className="text-sm text-cue-muted">{t.settings.studio.recording.autoStartDesc}</p>
          </div>
        </div>
      </div>

      {/* Pause Uploads */}
      <div>
        <h3 className="mb-4 flex items-center gap-2 font-display text-lg font-medium tracking-tight text-cue-text">
          <PauseCircle size={20} className="text-cue-lime" strokeWidth={1.75} />
          {t.settings.studio.recording.pauseUploads}
        </h3>

        <div className="rounded-cue-lg border border-white/[0.08] bg-cue-surface p-4">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h4 className="font-medium text-cue-text">{t.settings.studio.recording.pauseUploadsTitle}</h4>
              <Badge tone="info">{t.settings.studio.recording.beta}</Badge>
            </div>
            <Toggle
              checked={settings.pauseUploads}
              onChange={(v) => updateSettings({ pauseUploads: v })}
              aria-label={t.settings.studio.recording.pauseUploadsTitle}
            />
          </div>
          <p className="text-sm text-cue-muted">{t.settings.studio.recording.pauseUploadsDesc}</p>
        </div>
      </div>
    </div>
  );
}
