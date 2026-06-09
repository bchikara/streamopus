import React from 'react';
import { Video, SlidersHorizontal, Users, Check } from 'lucide-react';
import { Badge } from '@/components/cue';
import { StudioSettings, StreamingResolution } from '../../types';
import { STREAMING_PLATFORMS } from '../../constants';
import { useLanguage } from '@/contexts/LanguageContext';
import Toggle from '../Toggle';

interface LiveStreamContentProps {
  settings: StudioSettings;
  updateSettings: (updates: Partial<StudioSettings>) => void;
}

const pillActive = 'bg-cue-lime text-cue-bg';
const pillIdle = 'border border-white/10 bg-white/[0.04] text-cue-muted hover:bg-white/[0.08]';

export default function LiveStreamContent({ settings, updateSettings }: LiveStreamContentProps) {
  const { t } = useLanguage();

  return (
    <div className="space-y-8">
      <p className="text-sm text-cue-muted">
        {t.settings.studio.live.description}{' '}
        <a href="#" className="text-cue-lime hover:underline">{t.settings.studio.live.learnMore}</a>
      </p>

      {/* Livestream Section */}
      <div>
        <h3 className="mb-4 font-display text-lg font-medium tracking-tight text-cue-text">{t.settings.studio.live.livestream}</h3>

        <div className="mb-4">
          <h4 className="mb-3 font-medium text-cue-text">{t.settings.studio.live.destinations}</h4>
          <div className="flex flex-wrap gap-3">
            {STREAMING_PLATFORMS.map((platform) => (
              <button
                key={platform.name}
                className={`flex items-center gap-2 rounded-cue px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 ${platform.color}`}
              >
                <span className="font-bold">{platform.icon}</span>
                {platform.name}
              </button>
            ))}
            <button className="flex items-center gap-2 rounded-cue border border-white/10 bg-white/[0.04] px-4 py-2 text-sm font-medium text-cue-text transition-colors hover:bg-white/[0.08]">
              <Video size={16} strokeWidth={1.75} />
              {t.settings.studio.live.customRTMP}
            </button>
          </div>
        </div>
      </div>

      {/* Stream Settings */}
      <div>
        <h3 className="mb-4 flex items-center gap-2 font-display text-lg font-medium tracking-tight text-cue-text">
          <SlidersHorizontal size={20} className="text-cue-lime" strokeWidth={1.75} />
          {t.settings.studio.live.streamSettings}
        </h3>

        <div className="space-y-4">
          <div>
            <label className="mb-2 block text-sm font-medium text-cue-muted">
              {t.settings.studio.live.streamingResolution}
              <span className="mt-0.5 block text-xs font-normal text-cue-faint">{t.settings.studio.live.streamingResolutionDesc}</span>
            </label>
            <div className="flex gap-2">
              <button
                onClick={() => updateSettings({ streamingResolution: '720p' as StreamingResolution })}
                className={`rounded-full px-4 py-2 text-sm font-medium transition-colors ${
                  settings.streamingResolution === '720p' ? pillActive : pillIdle
                }`}
              >
                720p
              </button>
              <button
                onClick={() => updateSettings({ streamingResolution: '1080p' as StreamingResolution })}
                className={`flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition-colors ${
                  settings.streamingResolution === '1080p' ? pillActive : pillIdle
                }`}
              >
                1080p
                <Check size={14} className={settings.streamingResolution === '1080p' ? 'text-cue-bg' : 'text-cue-success'} />
              </button>
            </div>
          </div>

          <div className="rounded-cue-lg border border-white/[0.08] bg-cue-surface p-4">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h4 className="font-medium text-cue-text">{t.settings.studio.live.hideWatermark}</h4>
                <Badge tone="success">PRO</Badge>
              </div>
              <Toggle
                checked={settings.hideWatermark}
                onChange={(v) => updateSettings({ hideWatermark: v })}
                aria-label={t.settings.studio.live.hideWatermark}
              />
            </div>
            <p className="text-sm text-cue-muted">{t.settings.studio.live.hideWatermarkDesc}</p>
          </div>

          <div className="rounded-cue-lg border border-white/[0.08] bg-cue-surface p-4">
            <div className="mb-2 flex items-center justify-between">
              <h4 className="font-medium text-cue-text">{t.settings.studio.live.publicChat}</h4>
              <Toggle
                checked={settings.publicChat}
                onChange={(v) => updateSettings({ publicChat: v })}
                aria-label={t.settings.studio.live.publicChat}
              />
            </div>
            <p className="text-sm text-cue-muted">
              {t.settings.studio.live.publicChatDesc}{' '}
              <a href="#" className="text-cue-lime hover:underline">{t.settings.studio.live.learnMore}</a>
            </p>
          </div>
        </div>
      </div>

      {/* Audience Info */}
      <div>
        <h3 className="mb-4 flex items-center gap-2 font-display text-lg font-medium tracking-tight text-cue-text">
          <Users size={20} className="text-cue-lime" strokeWidth={1.75} />
          {t.settings.studio.live.audienceInfo}
        </h3>

        <div className="rounded-cue-lg border border-white/[0.08] bg-cue-surface p-4">
          <div className="mb-2 flex items-center justify-between">
            <h4 className="font-medium text-cue-text">{t.settings.studio.live.audienceCount}</h4>
            <Toggle
              checked={settings.audienceCount}
              onChange={(v) => updateSettings({ audienceCount: v })}
              aria-label={t.settings.studio.live.audienceCount}
            />
          </div>
          <p className="text-sm text-cue-muted">{t.settings.studio.live.audienceCountDesc}</p>
        </div>
      </div>
    </div>
  );
}
