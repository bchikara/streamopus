'use client';

import { useState } from 'react';
import { X, Settings2, ChevronDown, AlertCircle } from 'lucide-react';
import { useRecording } from '@/contexts/RecordingContext';

interface CleanStudioSettingsPanelProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenAllSettings: () => void;
}

export default function CleanStudioSettingsPanel({
  isOpen,
  onClose,
  onOpenAllSettings
}: CleanStudioSettingsPanelProps) {
  // Use recording context
  const {
    isRecording,
    qualitySettings,
    updateQualitySettings,
    recordingTitle,
    setRecordingTitle,
    recordingMode,
    setRecordingMode,
  } = useRecording();

  const [transcriptLanguage, setTranscriptLanguage] = useState('english');

  // Dropdown states
  const [showVideoDropdown, setShowVideoDropdown] = useState(false);
  const [showAudioDropdown, setShowAudioDropdown] = useState(false);
  const [showLanguageDropdown, setShowLanguageDropdown] = useState(false);

  // Dropdown options
  const videoOptions = [
    { value: '4k', label: '4K UHD (2160p)' },
    { value: '1080p', label: 'Full HD (1080p)' },
    { value: '720p', label: 'HD (720p)' },
    { value: '480p', label: 'SD (480p)' },
  ];

  const audioOptions = [
    { value: 'lossless', label: 'Lossless (Best)' },
    { value: 'maximum', label: 'Maximum (320 kbps)' },
    { value: 'high', label: 'High (192 kbps)' },
    { value: 'voice', label: 'Voice (64 kbps)' },
  ];

  const languageOptions = [
    { value: 'english', label: 'English' },
    { value: 'spanish', label: 'Spanish' },
    { value: 'french', label: 'French' },
    { value: 'german', label: 'German' },
    { value: 'hindi', label: 'Hindi' },
    { value: 'chinese', label: 'Chinese' },
    { value: 'japanese', label: 'Japanese' },
  ];

  if (!isOpen) return null;

  return (
    <>
      {/* Backdrop with enhanced blur */}
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-md z-40 transition-opacity duration-300"
        onClick={onClose}
      />

      {/* Side Panel - Glassmorphism Design */}
      <div className={`fixed right-0 top-0 bottom-0 w-full max-w-md backdrop-blur-2xl bg-cue-surface border-l border-white/[0.08] shadow-cue-panel z-50 overflow-y-auto transition-transform duration-300 ease-out ${
        isOpen ? 'translate-x-0' : 'translate-x-full'
      }`}>
        {/* Glassy overlay */}
        <div className="absolute inset-0 bg-gradient-to-br from-white/5 to-transparent pointer-events-none" />

        {/* Content */}
        <div className="relative">
          {/* Header with glassy effect */}
          <div className="sticky top-0 backdrop-blur-xl bg-cue-surface border-b border-white/[0.08] p-5 flex items-center justify-between z-10">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-cue bg-cue-lime/10 border border-cue-lime/25">
                <Settings2 className="w-5 h-5 text-cue-lime" />
              </div>
              <h2 className="text-lg font-bold text-cue-text">Quick Settings</h2>
            </div>
            <button
              onClick={onClose}
              className="text-cue-muted hover:text-cue-text transition-colors p-2 hover:bg-white/10 rounded-cue"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Content with padding */}
          <div className="p-6 space-y-6">
            {/* Recording Indicator with glassy design */}
            {isRecording && (
              <div className="relative backdrop-blur-xl bg-cue-danger/10 border border-cue-danger/30 rounded-cue-lg p-4 overflow-hidden">
                <div className="absolute inset-0 bg-cue-danger/5 animate-pulse" />
                <div className="relative flex items-center gap-2 text-sm text-cue-danger">
                  <div className="w-2 h-2 bg-cue-danger rounded-full animate-pulse shadow-lg shadow-cue-danger/50" />
                  <AlertCircle className="w-4 h-4" />
                  <span className="font-medium">Recording in progress - Some settings are locked</span>
                </div>
              </div>
            )}

            {/* Recording Title */}
            <div className="mb-6">
              <input
                type="text"
                value={recordingTitle}
                onChange={(e) => setRecordingTitle(e.target.value)}
                disabled={isRecording}
                placeholder="Untitled Recording"
                className={`w-full text-2xl font-semibold bg-transparent text-cue-text placeholder-cue-faint outline-none border-b-2 border-transparent hover:border-white/[0.08] focus:border-cue-lime pb-2 transition-colors ${
                  isRecording ? 'opacity-50 cursor-not-allowed' : ''
                }`}
              />
            </div>

            {/* Divider with glassy effect */}
            <div className="h-px bg-gradient-to-r from-transparent via-white/10 to-transparent" />

            {/* Recording Mode */}
            <div className="space-y-2.5">
              <label className="text-cue-text font-medium text-sm">Recording Mode</label>
              <div className="flex gap-3">
                <button
                  onClick={() => !isRecording && setRecordingMode('audio-video')}
                  disabled={isRecording}
                  className={`flex-1 px-4 py-3 rounded-cue-lg text-sm font-medium transition-all ${
                    recordingMode === 'audio-video'
                      ? 'bg-white/5 backdrop-blur-sm text-cue-text border-2 border-cue-lime'
                      : 'bg-white/5 backdrop-blur-sm text-cue-muted border border-white/[0.08] hover:bg-white/10'
                  } ${isRecording ? 'opacity-50 cursor-not-allowed' : ''}`}
                >
                  Video & Audio
                </button>
                <button
                  onClick={() => !isRecording && setRecordingMode('audio-only')}
                  disabled={isRecording}
                  className={`flex-1 px-4 py-3 rounded-cue-lg text-sm font-medium transition-all ${
                    recordingMode === 'audio-only'
                      ? 'bg-white/5 backdrop-blur-sm text-cue-text border-2 border-cue-lime'
                      : 'bg-white/5 backdrop-blur-sm text-cue-muted border border-white/[0.08] hover:bg-white/10'
                  } ${isRecording ? 'opacity-50 cursor-not-allowed' : ''}`}
                >
                  Audio Only
                </button>
              </div>
            </div>

            {/* Video Quality - Only show when recording mode is audio-video */}
            {recordingMode === 'audio-video' && (
              <div className="space-y-2.5 relative">
                <label className="text-cue-text font-medium text-sm">Video Quality</label>
                <button
                  onClick={() => !isRecording && setShowVideoDropdown(!showVideoDropdown)}
                  disabled={isRecording}
                  className={`w-full bg-white/5 backdrop-blur-sm border border-white/[0.08] text-cue-text px-4 py-3 rounded-cue-lg outline-none transition-all text-sm font-medium text-left flex items-center justify-between ${
                    isRecording
                      ? 'opacity-50 cursor-not-allowed'
                      : 'hover:border-white/[0.08] focus:border-cue-lime cursor-pointer'
                  }`}
                >
                  <span>{videoOptions.find(opt => opt.value === qualitySettings.videoQuality)?.label}</span>
                  <ChevronDown className={`w-4 h-4 text-cue-muted transition-transform ${showVideoDropdown ? 'rotate-180' : ''}`} />
                </button>

                {/* Dropdown Menu */}
                {showVideoDropdown && !isRecording && (
                  <>
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setShowVideoDropdown(false)}
                    />
                    <div className="absolute top-full left-0 right-0 mt-2 bg-cue-overlay border border-white/[0.08] rounded-cue-lg shadow-cue-panel overflow-hidden z-50">
                      {videoOptions.map((option) => (
                        <button
                          key={option.value}
                          onClick={() => {
                            updateQualitySettings({ videoQuality: option.value });
                            setShowVideoDropdown(false);
                          }}
                          className={`relative w-full px-4 py-3 text-left text-sm font-medium transition-colors ${
                            qualitySettings.videoQuality === option.value
                              ? 'bg-white/10 text-cue-text'
                              : 'text-cue-muted hover:bg-white/5 hover:text-cue-text'
                          }`}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Audio Quality */}
            <div className="space-y-2.5 relative">
              <label className="text-cue-text font-medium text-sm">Audio Quality</label>
              <button
                onClick={() => setShowAudioDropdown(!showAudioDropdown)}
                className="w-full bg-white/5 backdrop-blur-sm border border-white/[0.08] text-cue-text px-4 py-3 rounded-cue-lg outline-none hover:border-white/[0.08] focus:border-cue-lime transition-all cursor-pointer text-sm font-medium text-left flex items-center justify-between"
              >
                <span>{audioOptions.find(opt => opt.value === qualitySettings.audioQuality)?.label}</span>
                <ChevronDown className={`w-4 h-4 text-cue-muted transition-transform ${showAudioDropdown ? 'rotate-180' : ''}`} />
              </button>

              {/* Dropdown Menu */}
              {showAudioDropdown && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setShowAudioDropdown(false)}
                  />
                  <div className="absolute top-full left-0 right-0 mt-2 bg-cue-overlay border border-white/[0.08] rounded-cue-lg shadow-cue-panel overflow-hidden z-50">
                    {audioOptions.map((option) => (
                      <button
                        key={option.value}
                        onClick={() => {
                          updateQualitySettings({ audioQuality: option.value });
                          setShowAudioDropdown(false);
                        }}
                        className={`relative w-full px-4 py-3 text-left text-sm font-medium transition-colors ${
                          qualitySettings.audioQuality === option.value
                            ? 'bg-white/10 text-cue-text'
                            : 'text-cue-muted hover:bg-white/5 hover:text-cue-text'
                        }`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            {/* Transcript Language */}
            <div className="space-y-2.5 relative">
              <label className="text-cue-text font-medium text-sm">Transcript Language</label>
              <button
                onClick={() => setShowLanguageDropdown(!showLanguageDropdown)}
                className="w-full bg-white/5 backdrop-blur-sm border border-white/[0.08] text-cue-text px-4 py-3 rounded-cue-lg outline-none hover:border-white/[0.08] focus:border-cue-lime transition-all cursor-pointer text-sm font-medium text-left flex items-center justify-between"
              >
                <span>{languageOptions.find(opt => opt.value === transcriptLanguage)?.label}</span>
                <ChevronDown className={`w-4 h-4 text-cue-muted transition-transform ${showLanguageDropdown ? 'rotate-180' : ''}`} />
              </button>

              {/* Dropdown Menu */}
              {showLanguageDropdown && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setShowLanguageDropdown(false)}
                  />
                  <div className="absolute top-full left-0 right-0 mt-2 bg-cue-overlay border border-white/[0.08] rounded-cue-lg shadow-cue-panel overflow-hidden z-50 max-h-60 overflow-y-auto">
                    {languageOptions.map((option) => (
                      <button
                        key={option.value}
                        onClick={() => {
                          setTranscriptLanguage(option.value);
                          setShowLanguageDropdown(false);
                        }}
                        className={`relative w-full px-4 py-3 text-left text-sm font-medium transition-colors ${
                          transcriptLanguage === option.value
                            ? 'bg-white/10 text-cue-text'
                            : 'text-cue-muted hover:bg-white/5 hover:text-cue-text'
                        }`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            {/* Divider with glassy effect */}
            <div className="h-px bg-gradient-to-r from-transparent via-white/10 to-transparent" />

            {/* All Settings Button */}
            <button
              onClick={onOpenAllSettings}
              className="w-full px-6 py-3 rounded-cue-lg bg-cue-lime text-cue-bg font-semibold hover:bg-cue-lime/90 transition-all shadow-lg flex items-center justify-center gap-2"
            >
              <Settings2 className="w-4 h-4" />
              <span>All Settings</span>
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
