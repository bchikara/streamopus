import React from 'react';
import { motion } from 'framer-motion';
import { CheckCircle2, Info } from 'lucide-react';
import { useLanguage } from '@/contexts/LanguageContext';

export default function LanguageTab() {
  const { locale, setLocale, availableLocales, t } = useLanguage();

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
    >
      <h2 className="mb-6 font-display text-2xl font-medium tracking-tight text-cue-text">{t.settings.language.title}</h2>

      <div className="space-y-6">
        <div>
          <p className="mb-1 text-sm text-cue-muted">{t.settings.language.description}</p>
          <p className="text-sm text-cue-muted">{t.settings.language.transcriptNote}</p>
        </div>

        <div>
          <label className="mb-3 block text-sm font-medium text-cue-muted">
            {t.settings.language.interfaceLanguage}
          </label>

          <div className="space-y-3">
            {availableLocales.map((lang) => {
              const active = locale === lang.code;
              return (
                <button
                  key={lang.code}
                  onClick={() => setLocale(lang.code)}
                  className={`w-full rounded-cue-lg border p-4 text-left transition-colors ${
                    active
                      ? 'border-cue-lime/40 bg-cue-lime/[0.06]'
                      : 'border-white/[0.08] bg-cue-surface hover:border-white/[0.16] hover:bg-white/[0.06]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="font-medium text-cue-text">{lang.nativeName}</h4>
                      <p className="text-sm text-cue-muted">{lang.name}</p>
                    </div>
                    {active && <CheckCircle2 size={22} className="text-cue-lime" />}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="rounded-cue-lg border border-cue-lime/20 bg-cue-lime/[0.04] p-4">
          <div className="flex items-start gap-3">
            <Info size={20} className="mt-0.5 flex-shrink-0 text-cue-lime" />
            <div>
              <h4 className="mb-1 font-medium text-cue-text">Language changes apply immediately</h4>
              <p className="text-sm text-cue-muted">
                The entire application interface will update to the selected language. This setting is saved automatically and will persist across sessions.
              </p>
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  );
}
