import React from 'react';
import { User, CreditCard, Bell, Plug, Languages, Video, type LucideIcon } from 'lucide-react';
import { useLanguage } from '@/contexts/LanguageContext';
import { SettingsTab } from '../types';

interface SettingsSidebarProps {
  activeTab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
}

type NavTab = { id: SettingsTab; label: string; icon: LucideIcon };

export default function SettingsSidebar({ activeTab, onTabChange }: SettingsSidebarProps) {
  const { t } = useLanguage();

  const accountTabs: NavTab[] = [
    { id: 'profile', label: t.settings.profile.title, icon: User },
    { id: 'subscription', label: t.settings.subscription.title, icon: CreditCard },
    { id: 'notifications', label: t.settings.notifications.title, icon: Bell },
    { id: 'integrations', label: t.settings.integrations.title, icon: Plug },
    { id: 'language', label: t.settings.language.title, icon: Languages },
  ];

  const audioVideoTabs: NavTab[] = [
    { id: 'studio', label: t.settings.studio.title, icon: Video },
  ];

  const renderTab = (tab: NavTab) => {
    const Icon = tab.icon;
    const active = activeTab === tab.id;
    return (
      <button
        key={tab.id}
        onClick={() => onTabChange(tab.id)}
        className={`flex w-full items-center gap-3 rounded-cue px-3 py-2.5 text-left text-sm font-medium transition-colors ${
          active
            ? 'bg-cue-lime/10 text-cue-lime'
            : 'text-cue-muted hover:bg-white/[0.04] hover:text-cue-text'
        }`}
      >
        <Icon size={18} strokeWidth={1.75} />
        <span>{tab.label}</span>
      </button>
    );
  };

  return (
    <div className="sticky top-24 rounded-cue-lg border border-white/[0.08] bg-cue-surface p-4">
      {/* Account Section */}
      <div className="mb-6">
        <h3 className="mb-3 px-3 font-cockpit text-[11px] font-semibold uppercase tracking-wider text-cue-faint">
          {t.settings.yourAccount}
        </h3>
        <div className="space-y-1">{accountTabs.map(renderTab)}</div>
      </div>

      {/* Audio & Video Section */}
      <div>
        <h3 className="mb-3 px-3 font-cockpit text-[11px] font-semibold uppercase tracking-wider text-cue-faint">
          {t.settings.audioVideo}
        </h3>
        <div className="space-y-1">{audioVideoTabs.map(renderTab)}</div>
      </div>
    </div>
  );
}
