import React from 'react';
import { motion } from 'framer-motion';
import { useLanguage } from '@/contexts/LanguageContext';

export default function SubscriptionTab() {
  const { t } = useLanguage();

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
    >
      <h2 className="text-2xl font-bold text-white mb-6">{t.settings.subscription.title}</h2>
      <div className="glass-card rounded-2xl p-8 border border-white/10 text-center">
        <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-gradient-to-br from-opus-purple-600/20 to-opus-gold-500/20 flex items-center justify-center">
          <svg className="w-8 h-8 text-opus-gold-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
          </svg>
        </div>
        <h3 className="text-xl font-bold text-white mb-2">{t.settings.subscription.freePlan}</h3>
        <p className="text-gray-400 mb-6">{t.settings.subscription.upgradeMessage}</p>
        <button className="btn-primary px-6 py-3 rounded-xl">
          {t.settings.subscription.upgradeToPro}
        </button>
      </div>
    </motion.div>
  );
}
