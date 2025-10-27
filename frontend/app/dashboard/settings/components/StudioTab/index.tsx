import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { StudioSettings, StudioSubTab } from '../../types';
import { useLanguage } from '@/contexts/LanguageContext';
import GeneralContent from './GeneralContent';
import RecordingContent from './RecordingContent';
import LiveStreamContent from './LiveStreamContent';

interface StudioTabProps {
  settings: StudioSettings;
  updateSettings: (updates: Partial<StudioSettings>) => void;
}

export default function StudioTab({ settings, updateSettings }: StudioTabProps) {
  const { t } = useLanguage();
  const [activeSubTab, setActiveSubTab] = useState<StudioSubTab>('general');

  const getSubTabDescription = () => {
    switch (activeSubTab) {
      case 'general':
        return t.settings.studio.general.title;
      case 'recording':
        return t.settings.studio.recording.title;
      case 'live':
        return t.settings.studio.live.description;
      default:
        return '';
    }
  };

  const renderContent = () => {
    switch (activeSubTab) {
      case 'general':
        return <GeneralContent settings={settings} updateSettings={updateSettings} />;
      case 'recording':
        return <RecordingContent settings={settings} updateSettings={updateSettings} />;
      case 'live':
        return <LiveStreamContent settings={settings} updateSettings={updateSettings} />;
      default:
        return null;
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
    >
      {/* Studio Settings Sub-Tabs */}
      <div className="flex gap-2 mb-6 border-b border-white/10">
        <button
          onClick={() => setActiveSubTab('general')}
          className={`px-4 py-3 text-sm font-medium transition-all border-b-2 ${
            activeSubTab === 'general'
              ? 'border-opus-purple-500 text-white'
              : 'border-transparent text-gray-400 hover:text-white'
          }`}
        >
          {t.settings.studio.general.title}
        </button>
        <button
          onClick={() => setActiveSubTab('recording')}
          className={`px-4 py-3 text-sm font-medium transition-all border-b-2 ${
            activeSubTab === 'recording'
              ? 'border-opus-purple-500 text-white'
              : 'border-transparent text-gray-400 hover:text-white'
          }`}
        >
          {t.settings.studio.recording.title}
        </button>
        <button
          onClick={() => setActiveSubTab('live')}
          className={`px-4 py-3 text-sm font-medium transition-all border-b-2 ${
            activeSubTab === 'live'
              ? 'border-opus-purple-500 text-white'
              : 'border-transparent text-gray-400 hover:text-white'
          }`}
        >
          {t.settings.studio.live.title}
        </button>
      </div>

      <p className="text-sm text-gray-400 mb-6">
        {getSubTabDescription()}. <a href="#" className="text-opus-purple-400 hover:underline">{t.settings.studio.live.learnMore}</a>
      </p>

      {renderContent()}
    </motion.div>
  );
}
