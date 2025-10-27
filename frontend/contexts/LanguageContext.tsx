'use client';

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import enTranslations from '@/locales/en.json';
import esTranslations from '@/locales/es.json';
import frTranslations from '@/locales/fr.json';

type Locale = 'en' | 'es' | 'fr';

type TranslationObject = typeof enTranslations;

interface LanguageContextType {
  locale: Locale;
  t: TranslationObject;
  setLocale: (locale: Locale) => void;
  availableLocales: { code: Locale; name: string; nativeName: string }[];
}

const translations: Record<Locale, TranslationObject> = {
  en: enTranslations,
  es: esTranslations,
  fr: frTranslations,
};

const availableLocales = [
  { code: 'en' as Locale, name: 'English', nativeName: 'English' },
  { code: 'es' as Locale, name: 'Spanish', nativeName: 'Español' },
  { code: 'fr' as Locale, name: 'French', nativeName: 'Français' },
];

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [locale, setLocaleState] = useState<Locale>('en');

  // Load saved language preference on mount
  useEffect(() => {
    const savedLocale = localStorage.getItem('opus-locale') as Locale;
    if (savedLocale && translations[savedLocale]) {
      setLocaleState(savedLocale);
    }
  }, []);

  const setLocale = useCallback((newLocale: Locale) => {
    setLocaleState(newLocale);
    localStorage.setItem('opus-locale', newLocale);
  }, []);

  const value: LanguageContextType = {
    locale,
    t: translations[locale],
    setLocale,
    availableLocales,
  };

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};

export const useLanguage = () => {
  const context = useContext(LanguageContext);
  if (context === undefined) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return context;
};
