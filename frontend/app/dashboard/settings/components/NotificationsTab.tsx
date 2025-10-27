import React from 'react';
import { motion } from 'framer-motion';
import { useLanguage } from '@/contexts/LanguageContext';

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
      <h2 className="text-2xl font-bold text-white mb-6">{t.settings.notifications.title}</h2>
      <div className="space-y-4">
        {notificationSettings.map((item, index) => (
          <div
            key={index}
            className="glass-card rounded-xl p-4 border border-white/10 flex items-center justify-between"
          >
            <div>
              <h4 className="text-white font-semibold">{item.label}</h4>
              <p className="text-sm text-gray-400">{item.desc}</p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input type="checkbox" className="sr-only peer" defaultChecked />
              <div className="w-11 h-6 bg-gray-600 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-opus-purple-500 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-opus-purple-600"></div>
            </label>
          </div>
        ))}
      </div>
    </motion.div>
  );
}
