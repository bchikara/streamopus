import React from 'react';
import { StudioSettings } from '../../types';
import { useLanguage } from '@/contexts/LanguageContext';

interface GeneralContentProps {
  settings: StudioSettings;
  updateSettings: (updates: Partial<StudioSettings>) => void;
}

export default function GeneralContent({ settings, updateSettings }: GeneralContentProps) {
  const { t } = useLanguage();

  return (
    <div className="space-y-8">
      {/* Studio Info */}
      <div>
        <h3 className="text-xl font-bold text-white mb-4">{t.settings.studio.general.studioInfo}</h3>
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2">
              {t.settings.studio.general.studioName}
              <span className="block text-xs text-gray-500 font-normal">{t.settings.studio.general.studioNameDesc}</span>
            </label>
            <input
              type="text"
              value={settings.studioName}
              onChange={(e) => updateSettings({ studioName: e.target.value })}
              className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-opus-purple-500/50"
            />
          </div>

          <div className="flex items-center justify-between p-4 glass-card rounded-xl border border-white/10">
            <div>
              <h4 className="text-white font-semibold">{t.settings.studio.general.lobbyWaitingRoom}</h4>
              <p className="text-sm text-gray-400">{t.settings.studio.general.lobbyDesc}</p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={settings.lobbyWaitingRoom}
                onChange={(e) => updateSettings({ lobbyWaitingRoom: e.target.checked })}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-gray-600 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-opus-purple-500 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-opus-purple-600"></div>
            </label>
          </div>
        </div>
      </div>

      {/* Design */}
      <div>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-xl font-bold text-white flex items-center gap-2">
              {t.settings.studio.general.design}
              <span className="text-xs px-2 py-0.5 bg-opus-purple-600 rounded-full">{t.settings.studio.general.designNew}</span>
            </h3>
            <p className="text-sm text-gray-400">{t.settings.studio.general.designDesc}</p>
          </div>
          <button className="btn-primary px-4 py-2 rounded-xl flex items-center gap-2">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21a4 4 0 01-4-4V5a2 2 0 012-2h4a2 2 0 012 2v12a4 4 0 01-4 4zm0 0h12a2 2 0 002-2v-4a2 2 0 00-2-2h-2.343M11 7.343l1.657-1.657a2 2 0 012.828 0l2.829 2.829a2 2 0 010 2.828l-8.486 8.485M7 17h.01" />
            </svg>
            {t.settings.studio.general.customize}
          </button>
        </div>
      </div>

      {/* Language */}
      <div>
        <h3 className="text-xl font-bold text-white mb-4 flex items-center gap-2">
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5h12M9 3v2m1.048 9.5A18.022 18.022 0 016.412 9m6.088 9h7M11 21l5-10 5 10M12.751 5C11.783 10.77 8.07 15.61 3 18.129" />
          </svg>
          {t.settings.studio.general.language}
        </h3>
        <p className="text-sm text-gray-400 mb-4">{t.settings.studio.general.languageDesc}</p>

        <div>
          <label className="block text-sm font-medium text-gray-300 mb-2">{t.settings.studio.general.transcriptLanguage}</label>
          <select className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-opus-purple-500/50">
            <option>English</option>
            <option>Spanish</option>
            <option>French</option>
            <option>German</option>
          </select>
        </div>
      </div>

      {/* Studio Reactions */}
      <div>
        <h3 className="text-xl font-bold text-white mb-4 flex items-center gap-2">
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.828 14.828a4 4 0 01-5.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          {t.settings.studio.general.studioReactions}
        </h3>

        <div className="p-4 glass-card rounded-xl border border-white/10">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-white font-semibold">{t.settings.studio.general.reactionsTitle}</h4>
              <p className="text-sm text-gray-400">{t.settings.studio.general.reactionsDesc}</p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={settings.studioReactions}
                onChange={(e) => updateSettings({ studioReactions: e.target.checked })}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-gray-600 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-opus-purple-500 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-opus-purple-600"></div>
            </label>
          </div>
        </div>
      </div>

      {/* Remove Studio */}
      <div>
        <h3 className="text-xl font-bold text-white mb-4 flex items-center gap-2">
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
          </svg>
          {t.settings.studio.general.removeStudio}
        </h3>

        <div className="p-4 glass-card rounded-xl border border-red-500/20">
          <p className="text-gray-400 mb-4">{t.settings.studio.general.removeWarning}</p>
          <button className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl transition-colors">
            {t.settings.studio.general.removeButton}
          </button>
        </div>
      </div>
    </div>
  );
}
