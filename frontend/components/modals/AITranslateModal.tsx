'use client';

import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';

import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Globe, Volume2, ChevronDown, Check } from 'lucide-react';
import { useToast } from '@/contexts/ToastContext';


interface AITranslateModalProps {
  isOpen: boolean;
  onClose: () => void;
  recordingId: string;
  recordingName: string;
  onTranslationComplete?: () => void;
}

type ModalStep = 'language-selection' | 'voice-selection';

interface Language {
  code: string;
  name: string;
  nativeName: string;
}

interface Voice {
  id: string;
  name: string;
  gender: 'male' | 'female';
  description: string;
}

const LANGUAGES: Language[] = [
  { code: 'en', name: 'English', nativeName: 'English' },
  { code: 'es', name: 'Spanish', nativeName: 'Español' },
  { code: 'fr', name: 'French', nativeName: 'Français' },
  { code: 'de', name: 'German', nativeName: 'Deutsch' },
  { code: 'it', name: 'Italian', nativeName: 'Italiano' },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português' },
  { code: 'ru', name: 'Russian', nativeName: 'Русский' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語' },
  { code: 'ko', name: 'Korean', nativeName: '한국어' },
  { code: 'zh', name: 'Chinese', nativeName: '中文' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी' },
];

const VOICES: Voice[] = [
  { id: 'jenny', name: 'Jenny', gender: 'female', description: 'Clear, professional' },
  { id: 'emily', name: 'Emily', gender: 'female', description: 'Smooth, natural' },
  { id: 'mary', name: 'Mary', gender: 'female', description: 'Expressive, warm' },
  { id: 'sarah', name: 'Sarah', gender: 'female', description: 'Energetic, upbeat' },
  { id: 'rachel', name: 'Rachel', gender: 'female', description: 'Confident, articulate' },
  { id: 'laura', name: 'Laura', gender: 'female', description: 'Gentle, soothing' },
  { id: 'emma', name: 'Emma', gender: 'female', description: 'Bright, cheerful' },
  { id: 'sophia', name: 'Sophia', gender: 'female', description: 'Professional, polished' },
  { id: 'olivia', name: 'Olivia', gender: 'female', description: 'Friendly, approachable' },
  { id: 'isabella', name: 'Isabella', gender: 'female', description: 'Elegant, refined' },
  { id: 'james', name: 'James', gender: 'male', description: 'Strong, confident' },
  { id: 'david', name: 'David', gender: 'male', description: 'Deep, authoritative' },
  { id: 'michael', name: 'Michael', gender: 'male', description: 'Professional, articulate' },
  { id: 'alex', name: 'Alex', gender: 'male', description: 'Versatile, clear' },
  { id: 'william', name: 'William', gender: 'male', description: 'Calm, steady' },
  { id: 'robert', name: 'Robert', gender: 'male', description: 'Mature, reliable' },
  { id: 'thomas', name: 'Thomas', gender: 'male', description: 'Friendly, engaging' },
  { id: 'christopher', name: 'Christopher', gender: 'male', description: 'Dynamic, energetic' },
  { id: 'daniel', name: 'Daniel', gender: 'male', description: 'Warm, approachable' },
  { id: 'matthew', name: 'Matthew', gender: 'male', description: 'Smooth, sophisticated' },
];

export default function AITranslateModal({
  isOpen,
  onClose,
  recordingId,
  recordingName,
  onTranslationComplete,
}: AITranslateModalProps) {
  const [step, setStep] = useState<ModalStep>('language-selection');
  const [selectedLanguage, setSelectedLanguage] = useState<Language | null>(null);
  const [selectedVoice, setSelectedVoice] = useState<Voice | null>(null);
  const [languageDropdownOpen, setLanguageDropdownOpen] = useState(false);
  const [voiceDropdownOpen, setVoiceDropdownOpen] = useState(false);

  const languageDropdownRef = useRef<HTMLDivElement>(null);
  const voiceDropdownRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  const { showToast } = useToast();

  const translateAudioTrack = async (recordingId: string, targetLanguage: string, voiceId: string) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    const response = await fetch(`${API_BASE_URL}/api/recordings/${recordingId}/translate`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ recordingId, targetLanguage, voiceId }),
    });
    if (!response.ok) throw new Error('Failed to start translation');
    return response.json();
  };

  // Close dropdowns on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (languageDropdownRef.current && !languageDropdownRef.current.contains(event.target as Node)) {
        setLanguageDropdownOpen(false);
      }
      if (voiceDropdownRef.current && !voiceDropdownRef.current.contains(event.target as Node)) {
        setVoiceDropdownOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Reset modal state when closed
  useEffect(() => {
    if (!isOpen) {
      setStep('language-selection');
      setSelectedLanguage(null);
      setSelectedVoice(null);
    }
  }, [isOpen]);

  const handleLanguageSelect = (language: Language) => {
    setSelectedLanguage(language);
    setLanguageDropdownOpen(false);
  };

  const handleVoiceSelect = (voice: Voice) => {
    setSelectedVoice(voice);
    setVoiceDropdownOpen(false);
  };

  const handleContinueToVoiceSelection = () => {
    if (!selectedLanguage) {
      showToast('error', 'Please select a target language');
      return;
    }
    setStep('voice-selection');
  };

  const handlePlayPreview = async (voiceId: string) => {
    if (audioRef.current) {
      audioRef.current.src = `http://localhost:5001/preview/${voiceId}`;
      try {
        await audioRef.current.play();
      } catch (error) {
        logger.error('Error playing preview:', error);
      }
    }
  };

  const handleStartTranslation = () => {
    if (!selectedLanguage || !selectedVoice) {
      showToast('error', 'Please select both language and voice');
      return;
    }

    // Start translation immediately (fire and forget)
    translateAudioTrack(recordingId, selectedLanguage.code, selectedVoice.id).catch((error: unknown) => {
      logger.error('Translation error:', error);
      const message = error instanceof Error ? error.message : '';
      showToast('error', message || 'Failed to start translation. Please try again.');
    });

    // Close modal immediately after starting mutation
    onClose();

    // Show toast that translation is starting
    showToast(
      'success',
      `Translation started! Track will appear in the Tracks section with real-time progress.`
    );

    // Call onTranslationComplete callback if provided
    if (onTranslationComplete) {
      onTranslationComplete();
    }
  };

  return (
    <>
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4"
            onClick={onClose}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-[#1e2936] rounded-2xl shadow-2xl max-w-md w-full"
            >
              {/* Header */}
              <div className="flex items-center justify-between p-6 border-b border-gray-700">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-gradient-to-br from-opus-purple-500 to-opus-purple-600 flex items-center justify-center">
                    <Globe className="w-5 h-5 text-white" />
                  </div>
                  <div>
                    <h2 className="text-xl font-semibold text-white">AI Translate Audio</h2>
                    <p className="text-sm text-gray-400">{recordingName}</p>
                  </div>
                </div>
                <button
                  onClick={onClose}
                  className="text-gray-400 hover:text-white transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Content */}
              <div className="p-6">
                <AnimatePresence mode="wait">
                  {step === 'language-selection' && (
                    <motion.div
                      key="language-selection"
                      initial={{ opacity: 0, x: -20 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: 20 }}
                    >
                      <p className="text-gray-300 mb-4">
                        Select the target language for translation
                      </p>

                      {/* Language Dropdown */}
                      <div ref={languageDropdownRef} className="relative mb-6">
                        <button
                          onClick={() => setLanguageDropdownOpen(!languageDropdownOpen)}
                          className="w-full flex items-center justify-between px-4 py-3 bg-[#2d3748] border border-gray-600 rounded-lg text-white hover:border-opus-purple-500 transition-colors"
                        >
                          <span>
                            {selectedLanguage
                              ? `${selectedLanguage.name} (${selectedLanguage.nativeName})`
                              : 'Select language...'}
                          </span>
                          <ChevronDown
                            className={`w-5 h-5 transition-transform ${
                              languageDropdownOpen ? 'rotate-180' : ''
                            }`}
                          />
                        </button>

                        <AnimatePresence>
                          {languageDropdownOpen && (
                            <motion.div
                              initial={{ opacity: 0, y: -10 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -10 }}
                              className="absolute z-10 w-full mt-2 bg-[#2d3748] border border-gray-600 rounded-lg shadow-lg max-h-64 overflow-y-auto"
                            >
                              {LANGUAGES.map((language) => (
                                <button
                                  key={language.code}
                                  onClick={() => handleLanguageSelect(language)}
                                  className="w-full flex items-center justify-between px-4 py-3 hover:bg-[#3d4758] transition-colors text-left"
                                >
                                  <div>
                                    <div className="text-white font-medium">
                                      {language.name}
                                    </div>
                                    <div className="text-gray-400 text-sm">
                                      {language.nativeName}
                                    </div>
                                  </div>
                                  {selectedLanguage?.code === language.code && (
                                    <Check className="w-5 h-5 text-opus-purple-500" />
                                  )}
                                </button>
                              ))}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>

                      {/* Continue Button */}
                      <button
                        onClick={handleContinueToVoiceSelection}
                        disabled={!selectedLanguage}
                        className="w-full py-3 bg-gradient-to-r from-opus-purple-600 to-opus-purple-500 text-white rounded-lg font-medium hover:from-opus-purple-700 hover:to-opus-purple-600 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        Continue to Voice Selection
                      </button>
                    </motion.div>
                  )}

                  {step === 'voice-selection' && (
                    <motion.div
                      key="voice-selection"
                      initial={{ opacity: 0, x: -20 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: 20 }}
                    >
                      <p className="text-gray-300 mb-4">
                        Select a voice for the translated audio
                      </p>

                      {/* Voice Dropdown */}
                      <div ref={voiceDropdownRef} className="relative mb-6">
                        <button
                          onClick={() => setVoiceDropdownOpen(!voiceDropdownOpen)}
                          className="w-full flex items-center justify-between px-4 py-3 bg-[#2d3748] border border-gray-600 rounded-lg text-white hover:border-opus-purple-500 transition-colors"
                        >
                          <span>
                            {selectedVoice ? selectedVoice.name : 'Select voice...'}
                          </span>
                          <ChevronDown
                            className={`w-5 h-5 transition-transform ${
                              voiceDropdownOpen ? 'rotate-180' : ''
                            }`}
                          />
                        </button>

                        <AnimatePresence>
                          {voiceDropdownOpen && (
                            <motion.div
                              initial={{ opacity: 0, y: -10 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -10 }}
                              className="absolute z-10 w-full mt-2 bg-[#2d3748] border border-gray-600 rounded-lg shadow-lg max-h-80 overflow-y-auto"
                            >
                              {/* Female Voices */}
                              <div className="px-4 py-2 bg-[#1e2936] sticky top-0">
                                <span className="text-xs text-gray-400 font-medium uppercase">
                                  Female Voices
                                </span>
                              </div>
                              {VOICES.filter((v) => v.gender === 'female').map((voice) => (
                                <div
                                  key={voice.id}
                                  onClick={() => handleVoiceSelect(voice)}
                                  className="w-full flex items-center justify-between px-4 py-3 hover:bg-[#3d4758] transition-colors cursor-pointer group"
                                >
                                  <div className="flex-1">
                                    <div className="text-white font-medium">{voice.name}</div>
                                    <div className="text-gray-400 text-sm">
                                      {voice.description}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handlePlayPreview(voice.id);
                                      }}
                                      className="p-2 rounded-lg bg-[#1e2936] hover:bg-[#2d3748] transition-colors opacity-0 group-hover:opacity-100"
                                    >
                                      <Volume2 className="w-4 h-4 text-opus-purple-500" />
                                    </button>
                                    {selectedVoice?.id === voice.id && (
                                      <Check className="w-5 h-5 text-opus-purple-500" />
                                    )}
                                  </div>
                                </div>
                              ))}

                              {/* Male Voices */}
                              <div className="px-4 py-2 bg-[#1e2936] sticky top-0 mt-2">
                                <span className="text-xs text-gray-400 font-medium uppercase">
                                  Male Voices
                                </span>
                              </div>
                              {VOICES.filter((v) => v.gender === 'male').map((voice) => (
                                <div
                                  key={voice.id}
                                  onClick={() => handleVoiceSelect(voice)}
                                  className="w-full flex items-center justify-between px-4 py-3 hover:bg-[#3d4758] transition-colors cursor-pointer group"
                                >
                                  <div className="flex-1">
                                    <div className="text-white font-medium">{voice.name}</div>
                                    <div className="text-gray-400 text-sm">
                                      {voice.description}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handlePlayPreview(voice.id);
                                      }}
                                      className="p-2 rounded-lg bg-[#1e2936] hover:bg-[#2d3748] transition-colors opacity-0 group-hover:opacity-100"
                                    >
                                      <Volume2 className="w-4 h-4 text-opus-purple-500" />
                                    </button>
                                    {selectedVoice?.id === voice.id && (
                                      <Check className="w-5 h-5 text-opus-purple-500" />
                                    )}
                                  </div>
                                </div>
                              ))}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>

                      {/* Action Buttons */}
                      <div className="flex gap-3">
                        <button
                          onClick={() => setStep('language-selection')}
                          className="flex-1 py-3 bg-[#2d3748] text-white rounded-lg font-medium hover:bg-[#3d4758] transition-colors"
                        >
                          Back
                        </button>
                        <button
                          onClick={handleStartTranslation}
                          disabled={!selectedVoice}
                          className="flex-1 py-3 bg-gradient-to-r from-opus-purple-600 to-opus-purple-500 text-white rounded-lg font-medium hover:from-opus-purple-700 hover:to-opus-purple-600 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          Start Translation
                        </button>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Hidden audio element for voice previews */}
      <audio ref={audioRef} />
    </>
  );
}
