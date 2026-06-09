'use client';

import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { DashboardShell, Card } from '@/components/cue';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useLanguage } from '@/contexts/LanguageContext';
import SettingsSidebar from './components/SettingsSidebar';
import ProfileTab from './components/ProfileTab';
import SubscriptionTab from './components/SubscriptionTab';
import NotificationsTab from './components/NotificationsTab';
import LanguageTab from './components/LanguageTab';
import StudioTab from './components/StudioTab';
import { SettingsTab, StudioSettings } from './types';
import { INITIAL_STUDIO_SETTINGS } from './constants';

export default function SettingsPage() {
  const { user } = useUserProfile();
  const { t } = useLanguage();
  const [activeTab, setActiveTab] = useState<SettingsTab>('profile');
  const [studioSettings, setStudioSettings] = useState<StudioSettings>(INITIAL_STUDIO_SETTINGS);

  const updateStudioSettings = (updates: Partial<StudioSettings>) => {
    setStudioSettings((prev) => ({ ...prev, ...updates }));
  };

  const renderContent = () => {
    switch (activeTab) {
      case 'profile':
        return <ProfileTab user={user} />;
      case 'subscription':
        return <SubscriptionTab />;
      case 'notifications':
        return <NotificationsTab />;
      case 'language':
        return <LanguageTab />;
      case 'studio':
        return <StudioTab settings={studioSettings} updateSettings={updateStudioSettings} />;
      default:
        return (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3 }}
            className="py-12 text-center"
          >
            <h3 className="mb-2 font-display text-xl font-medium tracking-tight text-cue-text">{t.settings.comingSoon}</h3>
            <p className="text-cue-muted">{t.settings.underDevelopment}</p>
          </motion.div>
        );
    }
  };

  return (
    <DashboardShell title={t.settings.title} user={user ? { name: user.name } : undefined}>
      <div className="grid grid-cols-12 gap-6">
        {/* Left Sidebar - Settings Menu */}
        <div className="col-span-12 lg:col-span-3">
          <SettingsSidebar activeTab={activeTab} onTabChange={setActiveTab} />
        </div>

        {/* Right Content Area */}
        <div className="col-span-12 lg:col-span-9">
          <Card className="p-6 sm:p-8">{renderContent()}</Card>
        </div>
      </div>
    </DashboardShell>
  );
}
