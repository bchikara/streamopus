import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Tabs, type TabItem } from '@/components/cue';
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

  const subTabs: TabItem[] = [
    { id: 'general', label: t.settings.studio.general.title },
    { id: 'recording', label: t.settings.studio.recording.title },
    { id: 'live', label: t.settings.studio.live.title },
  ];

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
      <Tabs
        items={subTabs}
        value={activeSubTab}
        onChange={(id) => setActiveSubTab(id as StudioSubTab)}
        className="mb-6"
      />

      <p className="mb-6 text-sm text-cue-muted">
        {getSubTabDescription()}.{' '}
        <a href="#" className="text-cue-lime hover:underline">{t.settings.studio.live.learnMore}</a>
      </p>

      {renderContent()}
    </motion.div>
  );
}
