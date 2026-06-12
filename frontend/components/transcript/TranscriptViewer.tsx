'use client';

import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';

import React, { useRef, useEffect, useState } from 'react';
import { FileText, Copy, Check, Languages, Loader2 } from 'lucide-react';
import { useQuery } from '@apollo/client/react';
import { GET_TRANSCRIPT } from '@/lib/graphql/transcripts';


interface TranscriptWord {
  start: number;
  end: number;
  text: string;
  confidence?: number;
}

interface Translation {
  language: string;
  fullText: string;
  translatedAt: string;
}

export interface Transcript {
  id: string;
  recordingId: string;
  language: string;
  words: TranscriptWord[];
  fullText: string;
  duration: number;
  translations: Translation[];
  generatedAt: string;
  createdAt: string;
  updatedAt: string;
}

interface TranscriptViewerProps {
  recordingId: string | null;
  currentTime?: number;
  onWordClick?: (timestamp: number) => void;
  // Backward compatibility: accept old transcript format from WebSocket
  transcript?: Transcript;
  // Transcript status from recording
  transcriptStatus?: 'pending' | 'processing' | 'completed' | 'error';
  // Retry callback for failed transcript generation
  onRetryTranscript?: () => void;
  // Queue position for transcription jobs
  queuePosition?: number;
  // Progress percentage for transcription
  transcriptProgress?: number;
}

const SUPPORTED_LANGUAGES = [
  { code: 'original', name: 'Original Language' },
  { code: 'es', name: 'Spanish' },
  { code: 'fr', name: 'French' },
  { code: 'de', name: 'German' },
  { code: 'it', name: 'Italian' },
  { code: 'pt', name: 'Portuguese' },
  { code: 'ru', name: 'Russian' },
  { code: 'ja', name: 'Japanese' },
  { code: 'ko', name: 'Korean' },
  { code: 'zh-CN', name: 'Chinese (Simplified)' },
  { code: 'zh-TW', name: 'Chinese (Traditional)' },
  { code: 'ar', name: 'Arabic' },
  { code: 'hi', name: 'Hindi' },
  { code: 'nl', name: 'Dutch' },
  { code: 'pl', name: 'Polish' },
  { code: 'tr', name: 'Turkish' },
];

export default function TranscriptViewer({
  recordingId,
  currentTime = 0,
  onWordClick,
  transcript: legacyTranscript,
  transcriptStatus,
  onRetryTranscript,
  queuePosition,
  transcriptProgress,
}: TranscriptViewerProps) {
  const transcriptRef = useRef<HTMLDivElement>(null);
  const activeWordRefs = useRef<Map<number, HTMLSpanElement>>(new Map());

  const [copied, setCopied] = useState(false);
  const [selectedLanguage, setSelectedLanguage] = useState('original');
  const [translatedWords, setTranslatedWords] = useState<TranscriptWord[]>([]);
  const [isTranslating, setIsTranslating] = useState(false);

  // Fetch transcript from database using GraphQL query
  const { data, loading, error, refetch } = useQuery<{ transcript: Transcript }>(GET_TRANSCRIPT, {
    variables: { recordingId },
    skip: !recordingId,
    fetchPolicy: 'cache-and-network', // Always check for updates
  });

  const saveTranslation = async (recordingId: string, targetLanguage: string, translatedText: string) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    const response = await fetch(`${API_BASE_URL}/api/transcripts/${recordingId}/translations`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ recordingId, targetLanguage, translatedText }),
    });
    if (!response.ok) throw new Error('Failed to save translation');
    return response.json();
  };

  // Use either fetched transcript or legacy transcript from WebSocket
  const transcript = data?.transcript || legacyTranscript;

  // Refetch when recordingId changes
  useEffect(() => {
    if (recordingId) {
      refetch();
    }
  }, [recordingId, refetch]);

  // Find the active word index based on currentTime
  const getActiveWordIndex = () => {
    if (!transcript) return -1;

    // Find the last word that has started but not ended
    for (let i = transcript.words.length - 1; i >= 0; i--) {
      const word = transcript.words[i];
      if (currentTime >= word.start && currentTime <= word.end) {
        return i;
      }
    }
    return -1;
  };

  const activeWordIndex = getActiveWordIndex();

  // Get current words based on selected language
  const displayWords: TranscriptWord[] = selectedLanguage === 'original' ? (transcript?.words || []) : translatedWords;

  // Auto-scroll to active word
  useEffect(() => {
    if (activeWordIndex >= 0 && transcriptRef.current) {
      const activeWordElement = activeWordRefs.current.get(activeWordIndex);
      if (activeWordElement) {
        const containerRect = transcriptRef.current.getBoundingClientRect();
        const wordRect = activeWordElement.getBoundingClientRect();

        // Check if word is out of view
        if (wordRect.top < containerRect.top || wordRect.bottom > containerRect.bottom) {
          activeWordElement.scrollIntoView({
            behavior: 'smooth',
            block: 'center',
          });
        }
      }
    }
  }, [activeWordIndex]);

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  // Get current display text
  const getCurrentText = () => {
    if (!transcript) return '';

    if (selectedLanguage === 'original') {
      return transcript.fullText;
    }

    // Check if we have a saved translation in the database
    const savedTranslation = transcript.translations?.find(
      (t: Translation) => t.language === selectedLanguage
    );

    if (savedTranslation) {
      return savedTranslation.fullText;
    }

    // Fall back to locally translated words
    return translatedWords.map(w => w.text).join(' ');
  };

  // Copy transcript to clipboard
  const handleCopyTranscript = async () => {
    if (!transcript || isTranslating) return;

    const textToCopy = getCurrentText();
    if (!textToCopy) return;

    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (error) {
      logger.error('Failed to copy transcript:', error);
    }
  };

  // Handle language change and translate
  const handleLanguageChange = async (langCode: string) => {
    setSelectedLanguage(langCode);

    if (langCode === 'original' || !transcript) {
      setTranslatedWords([]); // Clear translated words when switching back to original
      return;
    }

    // Check if we already have this translation in the database
    const existingTranslation = transcript.translations?.find(
      (t: Translation) => t.language === langCode
    );

    if (existingTranslation) {
      // Split the saved translation back into words with same timing
      const translatedText = existingTranslation.fullText;
      const translatedWordsArray = translatedText.split(/\s+/).filter((word: string) => word.length > 0);

      const newTranslatedWords: TranscriptWord[] = transcript.words.map((originalWord, index) => ({
        start: originalWord.start,
        end: originalWord.end,
        text: translatedWordsArray[index] || originalWord.text,
        confidence: originalWord.confidence,
      }));

      setTranslatedWords(newTranslatedWords);
      return;
    }

    // No cached translation - translate now
    setIsTranslating(true);

    try {

      const response = await fetch('http://localhost:8000/graphql', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({
          query: `
            mutation TranslateTranscript($text: String!, $targetLanguage: String!) {
              translateTranscript(text: $text, targetLanguage: $targetLanguage) {
                translatedText
              }
            }
          `,
          variables: {
            text: transcript.fullText,
            targetLanguage: langCode,
          },
        }),
      });

      const result = await response.json();

      if (result.data?.translateTranscript?.translatedText) {
        const translatedText = result.data.translateTranscript.translatedText;
        const translatedWordsArray = translatedText.split(/\s+/).filter((word: string) => word.length > 0);


        // Map translated words to original word timings
        const newTranslatedWords: TranscriptWord[] = transcript.words.map((originalWord, index) => ({
          start: originalWord.start,
          end: originalWord.end,
          text: translatedWordsArray[index] || originalWord.text,
          confidence: originalWord.confidence,
        }));

        setTranslatedWords(newTranslatedWords);

        // Save translation to database
        try {
          await saveTranslation(transcript.recordingId || recordingId || '', langCode, translatedText);

          // Refetch to update cache
          await refetch();
        } catch (saveError) {
          logger.error('❌ Failed to save translation:', saveError);
          // Continue anyway - user can still use the translation
        }
      } else {
        logger.error('❌ No translated text in response');
      }
    } catch (error) {
      logger.error('❌ Translation error:', error);
    } finally {
      setIsTranslating(false);
    }
  };

  // Handle word click
  const handleWordClick = (timestamp: number) => {
    if (onWordClick) {
      onWordClick(timestamp);
    }
  };

  // Show "Generating transcript" state when transcript is being processed or queued
  if ((transcriptStatus === 'processing' || queuePosition) && !transcript) {
    return (
      <div className="h-[600px] flex flex-col items-center justify-center p-8 text-center bg-cue-surface border border-white/[0.08] rounded-cue-xl">
        {queuePosition && queuePosition > 0 ? (
          <svg className="w-12 h-12 text-cue-warn animate-pulse mb-4" fill="currentColor" viewBox="0 0 20 20">
            <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-12a1 1 0 10-2 0v4a1 1 0 00.293.707l2.828 2.829a1 1 0 101.415-1.415L11 9.586V6z" clipRule="evenodd" />
          </svg>
        ) : (
          <Loader2 className="w-8 h-8 text-cue-lime animate-spin mb-4" />
        )}
        <h3 className="text-xl font-display font-medium tracking-tight mb-2">
          {queuePosition && queuePosition > 0 ? (
            <span className="text-cue-warn">Queued - Position #{queuePosition}</span>
          ) : (
            <span className="text-cue-text">Generating transcript...</span>
          )}
        </h3>
        <p className="text-cue-muted text-sm max-w-sm">
          {queuePosition && queuePosition > 0 ? (
            `Waiting for ${queuePosition - 1} ${queuePosition === 2 ? 'job' : 'jobs'} ahead of this one.`
          ) : transcriptProgress ? (
            `Processing... ${transcriptProgress}% complete`
          ) : (
            'This may take a few minutes depending on the recording length.'
          )}
        </p>
      </div>
    );
  }

  // Show loading state while fetching transcript from database
  if (loading && !transcript) {
    return (
      <div className="h-[600px] flex flex-col items-center justify-center p-8 text-center bg-cue-surface border border-white/[0.08] rounded-cue-xl">
        <Loader2 className="w-8 h-8 text-cue-lime animate-spin mb-4" />
        <p className="text-cue-muted text-sm">Loading transcript...</p>
      </div>
    );
  }

  if (error) {
    logger.error('Transcript fetch error:', error);
  }

  // Show error state if transcript generation failed
  if (transcriptStatus === 'error' && !transcript) {
    return (
      <div className="h-[600px] flex flex-col items-center justify-center p-8 text-center bg-cue-surface border border-white/[0.08] rounded-cue-xl">
        <div className="w-16 h-16 mb-6 rounded-cue-lg bg-cue-danger/10 border border-cue-danger/20 flex items-center justify-center">
          <FileText className="w-8 h-8 text-cue-danger" />
        </div>
        <h3 className="text-xl font-display font-medium tracking-tight text-cue-text mb-2">Transcript generation failed</h3>
        <p className="text-cue-muted text-sm max-w-sm mb-6">
          An error occurred while generating the transcript. Please try again.
        </p>
        {onRetryTranscript && (
          <button
            onClick={onRetryTranscript}
            className="rounded-full bg-cue-lime px-4 py-2 text-sm font-medium text-cue-bg hover:brightness-105 transition-colors flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            Retry Transcript Generation
          </button>
        )}
      </div>
    );
  }

  // Show "Generate transcript" prompt when no transcript exists
  if (!transcript && !loading) {
    return (
      <div className="h-[600px] flex flex-col items-center justify-center p-8 text-center bg-cue-surface border border-white/[0.08] rounded-cue-xl">
        <div className="w-16 h-16 mb-6 rounded-cue-lg bg-cue-raised border border-white/[0.08] flex items-center justify-center">
          <FileText className="w-8 h-8 text-cue-faint" />
        </div>
        <h3 className="text-xl font-display font-medium tracking-tight text-cue-text mb-2">No transcript available</h3>
        <p className="text-cue-muted text-sm max-w-sm">
          Generate a transcript from the recording dropdown menu to view it here.
        </p>
      </div>
    );
  }

  return (
    <div className="h-[600px] flex flex-col bg-cue-surface border border-white/[0.08] rounded-cue-xl">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08]">
        <div className="flex items-center gap-3">
          <FileText className="w-5 h-5 text-cue-lime" />
          <h3 className="text-lg font-display font-medium tracking-tight text-cue-text">Transcript</h3>
        </div>

        <div className="flex items-center gap-4">
          {/* Language Selector */}
          <div className="relative">
            <select
              value={selectedLanguage}
              onChange={(e) => handleLanguageChange(e.target.value)}
              disabled={isTranslating}
              className="appearance-none bg-cue-raised border border-white/[0.08] rounded-cue px-3 py-1.5 pr-8 text-sm text-cue-text cursor-pointer hover:bg-white/10 transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code} className="bg-cue-overlay text-cue-text">
                  {lang.name}
                </option>
              ))}
            </select>
            <Languages className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 text-cue-muted pointer-events-none" />
          </div>

          {/* Copy Button */}
          <button
            onClick={handleCopyTranscript}
            disabled={isTranslating || !getCurrentText()}
            className="flex items-center gap-2 px-3 py-1.5 rounded-cue bg-cue-raised border border-white/[0.08] hover:bg-white/[0.06] transition-colors text-sm text-cue-text disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-cue-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
            title="Copy transcript"
          >
            {copied ? (
              <>
                <Check className="w-4 h-4 text-cue-success" />
                <span className="text-cue-success">Copied!</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Translation Loading State */}
      {isTranslating && (
        <div className="flex items-center justify-center gap-2 px-6 py-3 bg-cue-lime/10 border-b border-cue-lime/20">
          <Loader2 className="w-4 h-4 text-cue-lime animate-spin" />
          <span className="text-sm text-cue-lime">Translating transcript...</span>
        </div>
      )}

      {/* Transcript Content */}
      <div
        ref={transcriptRef}
        className="flex-1 overflow-y-auto px-6 py-4 space-y-2 scrollbar-thin scrollbar-thumb-white/10 scrollbar-track-transparent"
      >
        {displayWords.length > 0 ? (
          <div className="flex flex-wrap gap-x-2 gap-y-1">
            {displayWords.map((word, index) => {
              const isActive = index === activeWordIndex;
              return (
                <span
                  key={index}
                  ref={(el) => {
                    if (el) {
                      activeWordRefs.current.set(index, el);
                    }
                  }}
                  onClick={() => handleWordClick(word.start)}
                  className={`cursor-pointer transition-all duration-200 ${
                    isActive
                      ? 'text-cue-lime font-semibold scale-105 bg-cue-lime/15 px-1 rounded'
                      : 'text-cue-text hover:text-cue-lime'
                  }`}
                  title={`${formatTime(word.start)} - ${formatTime(word.end)}`}
                >
                  {word.text}
                </span>
              );
            })}
          </div>
        ) : (
          <div className="text-center text-cue-muted py-8">
            <p>No transcript words available</p>
          </div>
        )}
      </div>
    </div>
  );
}
