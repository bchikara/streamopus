'use client';

import React, { useState } from 'react';
import { motion } from 'framer-motion';
import DashboardLayout from '@/components/dashboard/DashboardLayout';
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
            className="text-center py-12"
          >
            <h3 className="text-xl font-bold text-white mb-2">{t.settings.comingSoon}</h3>
            <p className="text-gray-400">{t.settings.underDevelopment}</p>
          </motion.div>
        );
    }
  };

  return (
    <DashboardLayout>
      <div className="p-8 relative z-10">
        <h1 className="text-4xl font-bold text-white mb-8">{t.settings.title}</h1>

        <div className="grid grid-cols-12 gap-8">
          {/* Left Sidebar - Settings Menu */}
          <div className="col-span-3">
            <SettingsSidebar activeTab={activeTab} onTabChange={setActiveTab} />
          </div>

          {/* Right Content Area */}
          <div className="col-span-9">
            <div className="glass-card rounded-2xl p-8 border border-white/10">
              {renderContent()}
            </div>
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}
