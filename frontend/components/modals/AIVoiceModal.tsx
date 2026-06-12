'use client';

import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';

import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Zap, ShieldCheck, ChevronLeft, ChevronDown, Play, Pause, Check } from 'lucide-react';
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

interface GenerateVoiceInput {
  text: string;
  voiceId: string;
  projectId: string;
  speed: number;
  format: string;
}

interface UploadFileInput {
  projectId: string;
  name: string;
  fileName: string;
  fileUrl: string;
  fileType: string;
  duration: number;
  speakerCount: number;
  speakerName: string;
}

export default function AIVoiceModal({ isOpen, onClose, projectId, onRecordingCreated }: AIVoiceModalProps) {
  const { showToast } = useToast();
  const [step, setStep] = useState<Step>('input');
  const [text, setText] = useState('');
  const [selectedVoice, setSelectedVoice] = useState<string>('');
  const [speed, setSpeed] = useState(1.0);
  const [, setIsGenerating] = useState(false);
  const [generationProgress, setGenerationProgress] = useState(0);
  const [, setGeneratedAudioUrl] = useState<string>('');
  const [, setSelectedGender] = useState<'all' | 'male' | 'female' | 'neutral'>('all');
  const [playingPreview, setPlayingPreview] = useState<string>('');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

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

  const generateVoice = async (input: GenerateVoiceInput) => {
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

  const uploadFile = async (input: UploadFileInput) => {
    const response = await fetch(`${API_BASE_URL}/api/upload`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(input),
    });
    if (!response.ok) throw new Error('Failed to save recording');
    return response.json();
  };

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
    } catch (error: unknown) {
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
          <h2 className="font-display text-3xl font-medium tracking-tight text-cue-text">Convert text to speech.</h2>
          <span className="px-3 py-1 bg-cue-lime/15 border border-cue-lime/40 text-cue-lime text-sm font-medium rounded-full">
            BETA
          </span>
        </div>
        <p className="text-cue-muted text-base">
          Drop text and instantly get audio that sounds just like you.
          <br />
          Perfect for ad reads, intros and outros.{' '}
          <button className="text-cue-lime hover:brightness-110 transition-colors">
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
          className="w-full h-64 px-6 py-4 bg-white/[0.04] border border-white/10 rounded-cue text-cue-text placeholder-cue-faint text-base focus:outline-none focus:ring-2 focus:ring-cue-lime/30 focus:border-cue-lime/55 transition-all resize-none"
          maxLength={4096}
        />
        <div className="flex items-center justify-start mt-3 text-sm text-cue-muted">
          <span>{text.length} / 4096 characters</span>
        </div>
      </div>

      {/* Generate Button */}
      <button
        onClick={handleProceedToVoiceSelection}
        disabled={!text.trim()}
        className="w-full rounded-full bg-cue-lime hover:brightness-105 text-cue-bg px-6 py-4 font-medium flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed transition-all text-lg"
      >
        <Zap className="w-6 h-6" />
        Generate AI Voice
      </button>

      {/* Privacy Disclaimer */}
      <div className="mt-6 pt-6 border-t border-white/10 flex items-start gap-3">
        <div className="flex-shrink-0 mt-0.5">
          <ShieldCheck className="w-5 h-5 text-cue-muted" />
        </div>
        <p className="text-sm text-cue-muted leading-relaxed">
          Your recordings are never used to train AI. We use your last recording to recreate only your voice, and only if you click generate.{' '}
          <button className="text-cue-lime hover:brightness-110 transition-colors">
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
        className="mb-6 flex items-center gap-2 text-cue-muted hover:text-cue-text transition-colors"
      >
        <ChevronLeft className="w-5 h-5" />
        Back
      </button>

      {/* Header */}
      <div className="mb-8">
        <h2 className="font-display text-3xl font-medium tracking-tight text-cue-text mb-3">Select Voice</h2>
        <p className="text-cue-muted text-base">
          Choose a voice and adjust settings for your AI-generated speech
        </p>
      </div>

      {/* Voice Selector with Dropdown */}
      <div className="mb-6">
        <label className="block text-sm font-medium text-cue-muted mb-3">Select Voice</label>
        <div className="flex items-center gap-3">
          {/* Dropdown */}
          <div ref={dropdownRef} className="relative flex-1">
            <button
              onClick={() => setIsDropdownOpen(!isDropdownOpen)}
              className="w-full flex items-center justify-between px-5 py-4 bg-white/[0.04] border border-white/10 rounded-cue text-cue-text hover:bg-white/[0.07] transition-all"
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
                          ? 'bg-cue-info/15 text-cue-info border border-cue-info/30'
                          : voiceOptions.find(v => v.id === selectedVoice)?.gender === 'female'
                          ? 'bg-cue-warn/15 text-cue-warn border border-cue-warn/30'
                          : 'bg-cue-lime/15 text-cue-lime border border-cue-lime/30'
                      }`}>
                        {voiceOptions.find(v => v.id === selectedVoice)?.gender}
                      </span>
                    </div>
                    <span className="text-sm text-cue-muted ml-2">
                      {voiceOptions.find(v => v.id === selectedVoice)?.description}
                    </span>
                  </>
                ) : (
                  <span className="text-cue-faint">Choose a voice...</span>
                )}
              </div>
              <ChevronDown
                className={`w-5 h-5 text-cue-muted transition-transform ${isDropdownOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {/* Dropdown Menu - Positioned absolutely, overlays on modal content */}
            {isDropdownOpen && (
              <div className="absolute z-[100] w-full mt-2 bg-cue-raised rounded-cue shadow-cue-panel border border-white/10 max-h-[400px] overflow-y-auto">
                {voicesLoading ? (
                  <div className="px-4 py-8 text-center text-cue-muted">Loading voices...</div>
                ) : voiceOptions.length === 0 ? (
                  <div className="px-4 py-8 text-center text-cue-muted">No voices available</div>
                ) : (
                  voiceOptions.map((voice) => (
                    <div
                      key={voice.id}
                      onClick={() => {
                        setSelectedVoice(voice.id);
                        setIsDropdownOpen(false);
                      }}
                      className={`px-4 py-3 cursor-pointer transition-colors border-b border-white/[0.06] last:border-b-0 ${
                        selectedVoice === voice.id ? 'bg-white/[0.08]' : 'hover:bg-white/5'
                      }`}
                    >
                      <div className="font-medium text-cue-text mb-1">{voice.name}</div>
                      <p className="text-sm text-cue-muted">{voice.description}</p>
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
            className="px-6 py-4 bg-white/[0.04] border border-white/10 rounded-cue text-cue-text hover:bg-white/[0.07] disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center gap-2"
          >
            {playingPreview === selectedVoice ? (
              <>
                <Pause className="w-5 h-5" />
                <span className="font-medium">Stop</span>
              </>
            ) : (
              <>
                <Play className="w-5 h-5" />
                <span className="font-medium">Test</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Speed Control */}
      <div className="mb-8">
        <label className="block text-sm font-medium text-cue-muted mb-3">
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
              background: linear-gradient(135deg, rgba(199, 240, 0, 0.95), rgba(107, 128, 0, 0.95));
              backdrop-filter: blur(10px);
              border: 2px solid rgba(255, 255, 255, 0.3);
              box-shadow: 0 4px 12px rgba(199, 240, 0, 0.4), inset 0 1px 2px rgba(255, 255, 255, 0.3);
              cursor: pointer;
              transition: all 0.2s ease;
            }

            input[type="range"].custom-slider::-webkit-slider-thumb:hover {
              box-shadow: 0 6px 16px rgba(199, 240, 0, 0.6), inset 0 1px 2px rgba(255, 255, 255, 0.4);
              transform: scale(1.1);
            }

            input[type="range"].custom-slider::-moz-range-thumb {
              width: 24px;
              height: 24px;
              border-radius: 50%;
              background: linear-gradient(135deg, rgba(199, 240, 0, 0.95), rgba(107, 128, 0, 0.95));
              backdrop-filter: blur(10px);
              border: 2px solid rgba(255, 255, 255, 0.3);
              box-shadow: 0 4px 12px rgba(199, 240, 0, 0.4), inset 0 1px 2px rgba(255, 255, 255, 0.3);
              cursor: pointer;
              transition: all 0.2s ease;
            }

            input[type="range"].custom-slider::-moz-range-thumb:hover {
              box-shadow: 0 6px 16px rgba(199, 240, 0, 0.6), inset 0 1px 2px rgba(255, 255, 255, 0.4);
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
              background: `linear-gradient(to right, rgb(199, 240, 0) 0%, rgb(199, 240, 0) ${((speed - 0.5) / 1.5) * 100}%, rgba(255, 255, 255, 0.1) ${((speed - 0.5) / 1.5) * 100}%, rgba(255, 255, 255, 0.1) 100%)`
            }}
          />
        </div>
        <div className="flex justify-between text-xs text-cue-faint mt-2">
          <span>Slow</span>
          <span>Normal</span>
          <span>Fast</span>
        </div>
      </div>

      {/* Generate Button */}
      <button
        onClick={handleGenerateVoice}
        disabled={!selectedVoice}
        className="w-full rounded-full bg-cue-lime hover:brightness-105 text-cue-bg px-6 py-4 font-medium flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed transition-all text-lg"
      >
        <Zap className="w-6 h-6" />
        Generate AI Voice
      </button>

      {/* Privacy Disclaimer */}
      <div className="mt-6 text-center text-xs text-cue-faint">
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
              <stop offset="0%" stopColor="rgb(199, 240, 0)" />
              <stop offset="100%" stopColor="rgb(107, 128, 0)" />
            </linearGradient>
          </defs>
        </svg>
        {/* Percentage Text */}
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="font-display text-4xl font-medium text-cue-text">{generationProgress}%</span>
        </div>
      </div>

      {/* Status Text */}
      <h3 className="font-display text-2xl font-medium tracking-tight text-cue-text mb-3">Generating your AI voice...</h3>
      <p className="text-cue-muted text-center max-w-md mb-8">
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
            className="h-full bg-cue-lime rounded-full"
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
          <div className="w-16 h-16 bg-cue-success/15 border-2 border-cue-success rounded-full flex items-center justify-center">
            <Check className="w-8 h-8 text-cue-success" strokeWidth={3} />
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
            className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50"
          />

          {/* Modal */}
          <div className="fixed inset-0 flex items-center justify-center z-50 p-4 overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="bg-cue-overlay rounded-cue-xl p-8 max-w-2xl w-full border border-white/10 shadow-cue-panel relative my-8"
            >
              {/* Close Button */}
              {step !== 'generating' && (
                <button
                  onClick={onClose}
                  className="absolute top-6 right-6 rounded-md p-2 text-cue-muted hover:bg-white/5 hover:text-cue-text transition-all z-10"
                >
                  <X className="w-6 h-6" />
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
