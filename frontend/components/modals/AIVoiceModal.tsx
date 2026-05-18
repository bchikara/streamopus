'use client';

import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';

import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useToast } from '@/contexts/ToastContext';

const getAuthHeaders = (): Record<string, string> => {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
};

interface AIVoiceModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  onRecordingCreated?: () => void;
}

interface VoiceOption {
  id: string;
  name: string;
  gender: 'male' | 'female' | 'neutral';
  provider: string;
  voiceId: string;
  description: string;
  previewUrl?: string;
}

type Step = 'input' | 'voice-selection' | 'generating';

export default function AIVoiceModal({ isOpen, onClose, projectId, onRecordingCreated }: AIVoiceModalProps) {
  const { showToast } = useToast();
  const [step, setStep] = useState<Step>('input');
  const [text, setText] = useState('');
  const [selectedVoice, setSelectedVoice] = useState<string>('');
  const [speed, setSpeed] = useState(1.0);
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationProgress, setGenerationProgress] = useState(0);
  const [generatedAudioUrl, setGeneratedAudioUrl] = useState<string>('');
  const [selectedGender, setSelectedGender] = useState<'all' | 'male' | 'female' | 'neutral'>('all');
  const [playingPreview, setPlayingPreview] = useState<string>('');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  // Preloaded audio samples for instant preview (no API calls needed)
  const preloadedSamples: Record<string, string> = {
    'jenny': 'data:audio/wav;base64,...', // Will be replaced with actual preloaded samples
    'mary': 'data:audio/wav;base64,...',
    'david': 'data:audio/wav;base64,...',
    'alex': 'data:audio/wav;base64,...',
    'sarah': 'data:audio/wav;base64,...',
  };

  const [voiceOptions, setVoiceOptions] = useState<VoiceOption[]>([]);
  const [voicesLoading, setVoicesLoading] = useState(false);

  // Fetch voice options via REST
  useEffect(() => {
    if (!isOpen) return;
    setVoicesLoading(true);
    fetch(`${API_BASE_URL}/api/voices`, { credentials: 'include', headers: getAuthHeaders() })
      .then((r) => r.ok ? r.json() : { voices: [] })
      .then((data) => setVoiceOptions(data.voices || []))
      .catch(() => {})
      .finally(() => setVoicesLoading(false));
  }, [isOpen]);

  const generateVoice = async (input: any) => {
    const response = await fetch(`${API_BASE_URL}/api/voices/generate`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(input),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || 'Voice generation failed');
    return { data: { generateAIVoice: data } };
  };

  const uploadFile = async (input: any) => {
    const response = await fetch(`${API_BASE_URL}/api/upload`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(input),
    });
    if (!response.ok) throw new Error('Failed to save recording');
    return response.json();
  };

  // Filter voices by gender
  const filteredVoices = selectedGender === 'all'
    ? voiceOptions
    : voiceOptions.filter((v) => v.gender === selectedGender);

  // Set default voice
  useEffect(() => {
    if (voiceOptions.length > 0 && !selectedVoice) {
      setSelectedVoice(voiceOptions[0].id);
    }
  }, [voiceOptions, selectedVoice]);

  // Reset state when modal closes
  useEffect(() => {
    if (!isOpen) {
      setStep('input');
      setText('');
      setSelectedVoice('');
      setSpeed(1.0);
      setGeneratedAudioUrl('');
      setGenerationProgress(0);
      setSelectedGender('all');
      setPlayingPreview('');
      setIsDropdownOpen(false);
    }
  }, [isOpen]);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
    };

    if (isDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isDropdownOpen]);

  const handleProceedToVoiceSelection = () => {
    if (!text.trim()) {
      showToast('error', 'Please enter some text');
      return;
    }
    setStep('voice-selection');
  };

  const handleGenerateVoice = async () => {
    if (!selectedVoice) {
      showToast('error', 'Please select a voice');
      return;
    }

    setStep('generating');
    setIsGenerating(true);
    setGeneratedAudioUrl('');
    setGenerationProgress(0);

    // Simulate progress animation
    const progressInterval = setInterval(() => {
      setGenerationProgress((prev) => {
        if (prev >= 90) {
          clearInterval(progressInterval);
          return 90; // Hold at 90% until actual completion
        }
        return prev + 10;
      });
    }, 300);

    try {
      const selectedVoiceData = voiceOptions.find(v => v.id === selectedVoice);
      const voiceName = selectedVoiceData?.name || 'AI Voice';

      const { data } = await generateVoice({
        text: text.trim(),
        voiceId: selectedVoice,
        projectId: projectId,
        speed: speed,
        format: 'mp3',
      });

      clearInterval(progressInterval);
      setGenerationProgress(100);

      if (data?.generateAIVoice.success) {
        const audioUrl = data.generateAIVoice.audioUrl;
        setGeneratedAudioUrl(audioUrl);

        // Save as recording in the project
        try {
          const fileName = `AI-Voice-${voiceName}-${Date.now()}.mp3`;
          const recordingName = `${voiceName} - "${text.substring(0, 50)}${text.length > 50 ? '...' : ''}"`;
          const duration = data.generateAIVoice.duration || 0;

          await uploadFile({
            projectId: projectId,
            name: recordingName,
            fileName: fileName,
            fileUrl: audioUrl,
            fileType: 'audio/mpeg',
            duration: duration,
            speakerCount: 1,
            speakerName: voiceName,
          });

          showToast('success', 'AI Voice added to recordings!');

          // Call callback if provided
          if (onRecordingCreated) {
            onRecordingCreated();
          }

          // Close modal after short delay
          setTimeout(() => {
            onClose();
          }, 1500);
        } catch (uploadError) {
          logger.error('Error saving recording:', uploadError);
          showToast('success', 'Voice generated! (Recording save pending)');
        }
      } else {
        showToast('error', data?.generateAIVoice.message || 'Voice generation failed');
        setStep('voice-selection');
      }
    } catch (error: any) {
      clearInterval(progressInterval);
      logger.error('Error generating voice:', error);
      showToast('error', 'Failed to generate voice');
      setStep('voice-selection');
    } finally {
      setIsGenerating(false);
    }
  };

  const handlePlayPreview = (voiceId: string) => {
    if (playingPreview === voiceId) {
      // Stop preview
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }
      setPlayingPreview('');
      return;
    }

    // Map frontend voiceId to backend voiceId
    const voice = voiceOptions.find(v => v.id === voiceId);
    if (!voice) return;

    // Get the actual voiceId used by TTS service
    const ttsVoiceId = voice.voiceId;

    // Play preloaded sample instantly (no API call to generate)
    setPlayingPreview(voiceId);

    // Use TTS service preview endpoint (these are cached on server)
    const previewUrl = `${process.env.NEXT_PUBLIC_TTS_SERVICE_URL || 'http://localhost:5001'}/preview/${ttsVoiceId}`;

    if (audioRef.current) {
      audioRef.current.src = previewUrl;
      audioRef.current.play().catch((error) => {
        logger.error('Error playing preview:', error);
        showToast('error', 'Failed to play preview');
        setPlayingPreview('');
      });
      audioRef.current.onended = () => setPlayingPreview('');
    }
  };

  const renderInputStep = () => (
    <motion.div
      initial={{ opacity: 0, x: -20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 20 }}
      className="w-full"
    >
      {/* Header */}
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-3">
          <h2 className="text-3xl font-bold text-white">Convert text to speech.</h2>
          <span className="px-3 py-1 bg-opus-purple-600/30 border border-opus-purple-500/50 text-opus-purple-300 text-sm font-semibold rounded-full">
            BETA
          </span>
        </div>
        <p className="text-gray-400 text-base">
          Drop text and instantly get audio that sounds just like you.
          <br />
          Perfect for ad reads, intros and outros.{' '}
          <button className="text-opus-purple-400 hover:text-opus-purple-300 transition-colors">
            How it works
          </button>
        </p>
      </div>

      {/* Text Input */}
      <div className="mb-6">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Paste text here..."
          className="w-full h-64 px-6 py-4 bg-[#2d3748] border border-gray-600/50 rounded-xl text-white placeholder-gray-500 text-base focus:outline-none focus:ring-2 focus:ring-opus-purple-500/50 focus:border-opus-purple-500/50 transition-all resize-none"
          maxLength={4096}
        />
        <div className="flex items-center justify-start mt-3 text-sm text-gray-400">
          <span>{text.length} / 4096 characters</span>
        </div>
      </div>

      {/* Generate Button */}
      <button
        onClick={handleProceedToVoiceSelection}
        disabled={!text.trim()}
        className="w-full bg-opus-purple-600 hover:bg-opus-purple-700 text-white px-6 py-4 rounded-2xl font-semibold flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed transition-all text-lg shadow-lg shadow-opus-purple-500/25"
      >
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
        </svg>
        Generate AI Voice
      </button>

      {/* Privacy Disclaimer */}
      <div className="mt-6 pt-6 border-t border-white/10 flex items-start gap-3">
        <div className="flex-shrink-0 mt-0.5">
          <svg className="w-5 h-5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
          </svg>
        </div>
        <p className="text-sm text-gray-400 leading-relaxed">
          Your recordings are never used to train AI. We use your last recording to recreate only your voice, and only if you click generate.{' '}
          <button className="text-opus-purple-400 hover:text-opus-purple-300 transition-colors">
            Learn more
          </button>
        </p>
      </div>
    </motion.div>
  );

  const renderVoiceSelectionStep = () => (
    <motion.div
      initial={{ opacity: 0, x: -20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 20 }}
      className="w-full"
    >
      {/* Back Button */}
      <button
        onClick={() => setStep('input')}
        className="mb-6 flex items-center gap-2 text-gray-400 hover:text-white transition-colors"
      >
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
        </svg>
        Back
      </button>

      {/* Header */}
      <div className="mb-8">
        <h2 className="text-3xl font-bold text-white mb-3">Select Voice</h2>
        <p className="text-gray-400 text-base">
          Choose a voice and adjust settings for your AI-generated speech
        </p>
      </div>

      {/* Voice Selector with Dropdown */}
      <div className="mb-6">
        <label className="block text-sm font-medium text-gray-300 mb-3">Select Voice</label>
        <div className="flex items-center gap-3">
          {/* Dropdown */}
          <div ref={dropdownRef} className="relative flex-1">
            <button
              onClick={() => setIsDropdownOpen(!isDropdownOpen)}
              className="w-full flex items-center justify-between px-5 py-4 bg-[#2d3748] border border-gray-600/50 rounded-lg text-white hover:bg-[#374151] transition-all"
            >
              <div className="flex items-center gap-3">
                {selectedVoice && voiceOptions.find(v => v.id === selectedVoice) ? (
                  <>
                    <div className="flex items-center gap-2">
                      <span className="font-medium">
                        {voiceOptions.find(v => v.id === selectedVoice)?.name}
                      </span>
                      <span className={`px-2 py-0.5 text-xs rounded-full font-medium ${
                        voiceOptions.find(v => v.id === selectedVoice)?.gender === 'male'
                          ? 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                          : voiceOptions.find(v => v.id === selectedVoice)?.gender === 'female'
                          ? 'bg-pink-500/20 text-pink-300 border border-pink-500/30'
                          : 'bg-purple-500/20 text-purple-300 border border-purple-500/30'
                      }`}>
                        {voiceOptions.find(v => v.id === selectedVoice)?.gender}
                      </span>
                    </div>
                    <span className="text-sm text-gray-400 ml-2">
                      {voiceOptions.find(v => v.id === selectedVoice)?.description}
                    </span>
                  </>
                ) : (
                  <span className="text-gray-400">Choose a voice...</span>
                )}
              </div>
              <svg
                className={`w-5 h-5 text-gray-400 transition-transform ${isDropdownOpen ? 'rotate-180' : ''}`}
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>

            {/* Dropdown Menu - Positioned absolutely, overlays on modal content */}
            {isDropdownOpen && (
              <div className="absolute z-[100] w-full mt-2 bg-[#2d3748] rounded-lg shadow-2xl border border-gray-600/50 max-h-[400px] overflow-y-auto">
                {voicesLoading ? (
                  <div className="px-4 py-8 text-center text-gray-400">Loading voices...</div>
                ) : voiceOptions.length === 0 ? (
                  <div className="px-4 py-8 text-center text-gray-400">No voices available</div>
                ) : (
                  voiceOptions.map((voice) => (
                    <div
                      key={voice.id}
                      onClick={() => {
                        setSelectedVoice(voice.id);
                        setIsDropdownOpen(false);
                      }}
                      className={`px-4 py-3 cursor-pointer transition-colors border-b border-gray-600/30 last:border-b-0 ${
                        selectedVoice === voice.id ? 'bg-[#3d4a5f]' : 'hover:bg-[#374151]'
                      }`}
                    >
                      <div className="font-medium text-white mb-1">{voice.name}</div>
                      <p className="text-sm text-gray-400">{voice.description}</p>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Play Test Button */}
          <button
            onClick={() => selectedVoice && handlePlayPreview(selectedVoice)}
            disabled={!selectedVoice}
            className="px-6 py-4 bg-[#2d3748] border border-gray-600/50 rounded-lg text-white hover:bg-[#374151] disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center gap-2"
          >
            {playingPreview === selectedVoice ? (
              <>
                <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z" />
                </svg>
                <span className="font-medium">Stop</span>
              </>
            ) : (
              <>
                <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M8 5v14l11-7z" />
                </svg>
                <span className="font-medium">Test</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Speed Control */}
      <div className="mb-8">
        <label className="block text-sm font-medium text-gray-300 mb-3">
          Speed: {speed.toFixed(1)}x
        </label>
        <div className="relative">
          <style jsx>{`
            input[type="range"].custom-slider {
              -webkit-appearance: none;
              appearance: none;
              width: 100%;
              height: 8px;
              border-radius: 9999px;
              outline: none;
              cursor: pointer;
            }

            input[type="range"].custom-slider::-webkit-slider-thumb {
              -webkit-appearance: none;
              appearance: none;
              width: 24px;
              height: 24px;
              border-radius: 50%;
              background: linear-gradient(135deg, rgba(168, 85, 247, 0.9), rgba(124, 58, 237, 0.9));
              backdrop-filter: blur(10px);
              border: 2px solid rgba(255, 255, 255, 0.3);
              box-shadow: 0 4px 12px rgba(124, 58, 237, 0.4), inset 0 1px 2px rgba(255, 255, 255, 0.3);
              cursor: pointer;
              transition: all 0.2s ease;
            }

            input[type="range"].custom-slider::-webkit-slider-thumb:hover {
              box-shadow: 0 6px 16px rgba(124, 58, 237, 0.6), inset 0 1px 2px rgba(255, 255, 255, 0.4);
              transform: scale(1.1);
            }

            input[type="range"].custom-slider::-moz-range-thumb {
              width: 24px;
              height: 24px;
              border-radius: 50%;
              background: linear-gradient(135deg, rgba(168, 85, 247, 0.9), rgba(124, 58, 237, 0.9));
              backdrop-filter: blur(10px);
              border: 2px solid rgba(255, 255, 255, 0.3);
              box-shadow: 0 4px 12px rgba(124, 58, 237, 0.4), inset 0 1px 2px rgba(255, 255, 255, 0.3);
              cursor: pointer;
              transition: all 0.2s ease;
            }

            input[type="range"].custom-slider::-moz-range-thumb:hover {
              box-shadow: 0 6px 16px rgba(124, 58, 237, 0.6), inset 0 1px 2px rgba(255, 255, 255, 0.4);
              transform: scale(1.1);
            }
          `}</style>
          <input
            type="range"
            min="0.5"
            max="2.0"
            step="0.1"
            value={speed}
            onChange={(e) => setSpeed(parseFloat(e.target.value))}
            className="custom-slider"
            style={{
              background: `linear-gradient(to right, rgb(124, 58, 237) 0%, rgb(124, 58, 237) ${((speed - 0.5) / 1.5) * 100}%, rgba(255, 255, 255, 0.1) ${((speed - 0.5) / 1.5) * 100}%, rgba(255, 255, 255, 0.1) 100%)`
            }}
          />
        </div>
        <div className="flex justify-between text-xs text-gray-500 mt-2">
          <span>Slow</span>
          <span>Normal</span>
          <span>Fast</span>
        </div>
      </div>

      {/* Generate Button */}
      <button
        onClick={handleGenerateVoice}
        disabled={!selectedVoice}
        className="w-full bg-opus-purple-600 hover:bg-opus-purple-700 text-white px-6 py-4 rounded-2xl font-semibold flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed transition-all text-lg shadow-lg shadow-opus-purple-500/25"
      >
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
        </svg>
        Generate AI Voice
      </button>

      {/* Privacy Disclaimer */}
      <div className="mt-6 text-center text-xs text-gray-500">
        Your generated audio will be saved to this project. By generating, you agree that your content complies with our terms of service.
      </div>
    </motion.div>
  );

  const renderGeneratingStep = () => (
    <motion.div
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.95 }}
      className="w-full flex flex-col items-center justify-center py-16"
    >
      {/* Progress Circle */}
      <div className="relative w-40 h-40 mb-8">
        {/* Background Circle */}
        <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100">
          <circle
            cx="50"
            cy="50"
            r="42"
            fill="none"
            stroke="rgba(255, 255, 255, 0.1)"
            strokeWidth="8"
          />
          <circle
            cx="50"
            cy="50"
            r="42"
            fill="none"
            stroke="url(#gradient)"
            strokeWidth="8"
            strokeDasharray={`${2 * Math.PI * 42}`}
            strokeDashoffset={`${2 * Math.PI * 42 * (1 - generationProgress / 100)}`}
            strokeLinecap="round"
            className="transition-all duration-500"
          />
          <defs>
            <linearGradient id="gradient" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="rgb(124, 58, 237)" />
              <stop offset="100%" stopColor="rgb(168, 85, 247)" />
            </linearGradient>
          </defs>
        </svg>
        {/* Percentage Text */}
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="text-4xl font-bold text-white">{generationProgress}%</span>
        </div>
      </div>

      {/* Status Text */}
      <h3 className="text-2xl font-bold text-white mb-3">Generating your AI voice...</h3>
      <p className="text-gray-400 text-center max-w-md mb-8">
        {generationProgress < 30 && "Processing your text..."}
        {generationProgress >= 30 && generationProgress < 60 && "Synthesizing voice..."}
        {generationProgress >= 60 && generationProgress < 90 && "Creating audio file..."}
        {generationProgress >= 90 && generationProgress < 100 && "Finalizing..."}
        {generationProgress === 100 && "Saving to project..."}
      </p>

      {/* Progress Bar */}
      <div className="w-full max-w-md">
        <div className="w-full h-3 bg-white/10 rounded-full overflow-hidden">
          <motion.div
            className="h-full bg-gradient-to-r from-opus-purple-600 via-opus-purple-500 to-opus-purple-400 rounded-full"
            initial={{ width: 0 }}
            animate={{ width: `${generationProgress}%` }}
            transition={{ duration: 0.5, ease: "easeOut" }}
          />
        </div>
      </div>

      {/* Success Animation (when complete) */}
      {generationProgress === 100 && (
        <motion.div
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          className="mt-8"
        >
          <div className="w-16 h-16 bg-green-500/20 border-2 border-green-500 rounded-full flex items-center justify-center">
            <svg className="w-8 h-8 text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
            </svg>
          </div>
        </motion.div>
      )}
    </motion.div>
  );

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={step !== 'generating' ? onClose : undefined}
            className="fixed inset-0 bg-[#0f1419]/95 backdrop-blur-sm z-50"
          />

          {/* Modal */}
          <div className="fixed inset-0 flex items-center justify-center z-50 p-4 overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="bg-[#1e2936] rounded-2xl p-8 max-w-2xl w-full border border-gray-700/50 shadow-2xl relative my-8"
            >
              {/* Close Button */}
              {step !== 'generating' && (
                <button
                  onClick={onClose}
                  className="absolute top-6 right-6 p-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-xl transition-all z-10"
                >
                  <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              )}

              {/* Content */}
              <AnimatePresence mode="wait">
                {step === 'input' && <div key="input">{renderInputStep()}</div>}
                {step === 'voice-selection' && <div key="voice-selection">{renderVoiceSelectionStep()}</div>}
                {step === 'generating' && <div key="generating">{renderGeneratingStep()}</div>}
              </AnimatePresence>

              {/* Hidden audio element for previews */}
              <audio ref={audioRef} className="hidden" />
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  );
}
