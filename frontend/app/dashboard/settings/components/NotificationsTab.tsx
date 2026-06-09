import React from 'react';
import { motion } from 'framer-motion';
import { useLanguage } from '@/contexts/LanguageContext';
import Toggle from './Toggle';

export default function NotificationsTab() {
  const { t } = useLanguage();

  const notificationSettings = [
    { label: t.settings.notifications.emailNotifications, desc: t.settings.notifications.emailDesc },
    { label: t.settings.notifications.desktopNotifications, desc: t.settings.notifications.desktopDesc },
    { label: t.settings.notifications.recordingReminders, desc: t.settings.notifications.recordingDesc },
  ];

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
    >
      <h2 className="mb-6 font-display text-2xl font-medium tracking-tight text-cue-text">{t.settings.notifications.title}</h2>
      <div className="space-y-3">
        {notificationSettings.map((item, index) => (
          <div
            key={index}
            className="flex items-center justify-between rounded-cue-lg border border-white/[0.08] bg-cue-surface p-4"
          >
            <div>
              <h4 className="font-medium text-cue-text">{item.label}</h4>
              <p className="text-sm text-cue-muted">{item.desc}</p>
            </div>
            <Toggle defaultChecked aria-label={item.label} />
          </div>
        ))}
      </div>
    </motion.div>
  );
}
