import React from 'react';
import { StudioSettings, StreamingResolution } from '../../types';
import { STREAMING_PLATFORMS } from '../../constants';
import { useLanguage } from '@/contexts/LanguageContext';

interface LiveStreamContentProps {
  settings: StudioSettings;
  updateSettings: (updates: Partial<StudioSettings>) => void;
}

export default function LiveStreamContent({ settings, updateSettings }: LiveStreamContentProps) {
  const { t } = useLanguage();

  return (
    <div className="space-y-8">
      <p className="text-sm text-gray-400">
        {t.settings.studio.live.description} <a href="#" className="text-opus-purple-400 hover:underline">{t.settings.studio.live.learnMore}</a>
      </p>

      {/* Livestream Section */}
      <div>
        <h3 className="text-xl font-bold text-white mb-4">{t.settings.studio.live.livestream}</h3>

        <div className="mb-4">
          <h4 className="text-white font-semibold mb-3">{t.settings.studio.live.destinations}</h4>
          <div className="flex flex-wrap gap-3">
            {STREAMING_PLATFORMS.map((platform) => (
              <button
                key={platform.name}
                className={`px-4 py-2 ${platform.color} text-white rounded-lg flex items-center gap-2 hover:opacity-90 transition-opacity`}
              >
                <span className="font-bold">{platform.icon}</span>
                {platform.name}
              </button>
            ))}
            <button className="px-4 py-2 bg-white/5 border border-white/10 text-white rounded-lg flex items-center gap-2 hover:bg-white/10 transition-colors">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
              </svg>
              {t.settings.studio.live.customRTMP}
            </button>
          </div>
        </div>
      </div>

      {/* Stream Settings */}
      <div>
        <h3 className="text-xl font-bold text-white mb-4 flex items-center gap-2">
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
          {t.settings.studio.live.streamSettings}
        </h3>

        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2">
              {t.settings.studio.live.streamingResolution}
              <span className="block text-xs text-gray-500 font-normal">{t.settings.studio.live.streamingResolutionDesc}</span>
            </label>
            <div className="flex gap-2">
              <button
                onClick={() => updateSettings({ streamingResolution: '720p' as StreamingResolution })}
                className={`px-4 py-2 rounded-xl transition-all ${
                  settings.streamingResolution === '720p'
                    ? 'bg-opus-purple-600 text-white'
                    : 'bg-white/5 text-gray-400 border border-white/10'
                }`}
              >
                720p
              </button>
              <button
                onClick={() => updateSettings({ streamingResolution: '1080p' as StreamingResolution })}
                className={`px-4 py-2 rounded-xl transition-all flex items-center gap-2 ${
                  settings.streamingResolution === '1080p'
                    ? 'bg-opus-purple-600 text-white'
                    : 'bg-white/5 text-gray-400 border border-white/10'
                }`}
              >
                1080p
                <span className="text-xs px-1.5 py-0.5 bg-green-600 rounded">✓</span>
              </button>
            </div>
          </div>

          <div className="p-4 glass-card rounded-xl border border-white/10">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <h4 className="text-white font-semibold">{t.settings.studio.live.hideWatermark}</h4>
                <span className="text-xs px-1.5 py-0.5 bg-green-600 rounded">✓</span>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.hideWatermark}
                  onChange={(e) => updateSettings({ hideWatermark: e.target.checked })}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-gray-600 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-opus-purple-500 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-gray-600"></div>
              </label>
            </div>
            <p className="text-sm text-gray-400">{t.settings.studio.live.hideWatermarkDesc}</p>
          </div>

          <div className="p-4 glass-card rounded-xl border border-white/10">
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-white font-semibold">{t.settings.studio.live.publicChat}</h4>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.publicChat}
                  onChange={(e) => updateSettings({ publicChat: e.target.checked })}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-gray-600 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-opus-purple-500 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-opus-purple-600"></div>
              </label>
            </div>
            <p className="text-sm text-gray-400">
              {t.settings.studio.live.publicChatDesc} <a href="#" className="text-opus-purple-400 hover:underline">{t.settings.studio.live.learnMore}</a>
            </p>
          </div>
        </div>
      </div>

      {/* Audience Info */}
      <div>
        <h3 className="text-xl font-bold text-white mb-4 flex items-center gap-2">
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
          </svg>
          {t.settings.studio.live.audienceInfo}
        </h3>

        <div className="p-4 glass-card rounded-xl border border-white/10">
          <div className="flex items-center justify-between mb-2">
            <h4 className="text-white font-semibold">{t.settings.studio.live.audienceCount}</h4>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={settings.audienceCount}
                onChange={(e) => updateSettings({ audienceCount: e.target.checked })}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-gray-600 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-opus-purple-500 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-opus-purple-600"></div>
            </label>
          </div>
          <p className="text-sm text-gray-400">{t.settings.studio.live.audienceCountDesc}</p>
        </div>
      </div>
    </div>
  );
}
