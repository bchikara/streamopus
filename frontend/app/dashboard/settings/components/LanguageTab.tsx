import React from 'react';
import { motion } from 'framer-motion';
import { useLanguage } from '@/contexts/LanguageContext';

export default function LanguageTab() {
  const { locale, setLocale, availableLocales, t } = useLanguage();

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
    >
      <h2 className="text-2xl font-bold text-white mb-6">{t.settings.language.title}</h2>

      <div className="space-y-6">
        <div>
          <p className="text-sm text-gray-400 mb-1">{t.settings.language.description}</p>
          <p className="text-sm text-gray-400 mb-6">{t.settings.language.transcriptNote}</p>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-300 mb-3">
            {t.settings.language.interfaceLanguage}
          </label>

          <div className="space-y-3">
            {availableLocales.map((lang) => (
              <button
                key={lang.code}
                onClick={() => setLocale(lang.code)}
                className={`w-full p-4 rounded-xl border-2 transition-all text-left ${
                  locale === lang.code
                    ? 'border-opus-purple-500 bg-opus-purple-500/10'
                    : 'border-white/10 bg-white/5 hover:border-white/20'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-white font-semibold">{lang.nativeName}</h4>
                    <p className="text-sm text-gray-400">{lang.name}</p>
                  </div>
                  {locale === lang.code && (
                    <svg className="w-6 h-6 text-opus-purple-400" fill="currentColor" viewBox="0 0 20 20">
                      <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                    </svg>
                  )}
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="p-4 glass-card rounded-xl border border-opus-purple-500/20">
          <div className="flex items-start gap-3">
            <svg className="w-5 h-5 text-opus-purple-400 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <div>
              <h4 className="text-white font-semibold mb-1">Language changes apply immediately</h4>
              <p className="text-sm text-gray-400">
                The entire application interface will update to the selected language. This setting is saved automatically and will persist across sessions.
              </p>
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  );
}
