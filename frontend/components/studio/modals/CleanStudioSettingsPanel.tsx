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
      <div className={`fixed right-0 top-0 bottom-0 w-full max-w-md backdrop-blur-2xl bg-gradient-to-br from-[#0A0A0A]/95 via-[#1a1a1a]/90 to-[#0A0A0A]/95 border-l border-white/10 shadow-2xl z-50 overflow-y-auto transition-transform duration-300 ease-out ${
        isOpen ? 'translate-x-0' : 'translate-x-full'
      }`}>
        {/* Glassy overlay */}
        <div className="absolute inset-0 bg-gradient-to-br from-white/5 to-transparent pointer-events-none" />

        {/* Content */}
        <div className="relative">
          {/* Header with glassy effect */}
          <div className="sticky top-0 backdrop-blur-xl bg-[#0A0A0A]/90 border-b border-white/10 p-5 flex items-center justify-between z-10">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-[#7C3AED]/10 border border-[#7C3AED]/20">
                <Settings2 className="w-5 h-5 text-[#7C3AED]" />
              </div>
              <h2 className="text-lg font-bold text-white">Quick Settings</h2>
            </div>
            <button
              onClick={onClose}
              className="text-gray-400 hover:text-white transition-colors p-2 hover:bg-white/10 rounded-lg"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Content with padding */}
          <div className="p-6 space-y-6">
            {/* Recording Indicator with glassy design */}
            {isRecording && (
              <div className="relative backdrop-blur-xl bg-gradient-to-r from-red-500/10 to-[#7C3AED]/10 border border-red-500/30 rounded-xl p-4 overflow-hidden">
                <div className="absolute inset-0 bg-gradient-to-r from-red-500/5 to-[#7C3AED]/5 animate-pulse" />
                <div className="relative flex items-center gap-2 text-sm text-red-300">
                  <div className="w-2 h-2 bg-red-500 rounded-full animate-pulse shadow-lg shadow-red-500/50" />
                  <AlertCircle className="w-4 h-4" />
                  <span className="font-medium">Recording in progress - Some settings are locked</span>
                </div>
              </div>
            )}

            {/* Recording Title with glassy input */}
            <div className="relative">
              <input
                type="text"
                value={recordingTitle}
                onChange={(e) => setRecordingTitle(e.target.value)}
                disabled={isRecording}
                className={`w-full bg-white/5 backdrop-blur-xl border border-white/10 rounded-xl px-4 py-3 text-xl font-bold outline-none transition-all ${
                  isRecording
                    ? 'text-gray-500 cursor-not-allowed opacity-50'
                    : 'text-gray-400 focus:text-white focus:border-[#7C3AED]/50 focus:bg-white/10'
                }`}
                placeholder="Untitled Recording"
              />
            </div>

            {/* Divider with glassy effect */}
            <div className="h-px bg-gradient-to-r from-transparent via-white/10 to-transparent" />

            {/* Recording Type with glassy buttons */}
            <div className="space-y-2.5">
              <label className="text-white font-medium text-sm">Recording Mode</label>
              <div className="flex gap-2">
                <button
                  onClick={() => !isRecording && setRecordingMode('audio-video')}
                  disabled={isRecording}
                  className={`flex-1 px-4 py-2.5 rounded-xl text-sm font-medium transition-all backdrop-blur-xl ${
                    recordingMode === 'audio-video'
                      ? 'bg-gradient-to-r from-[#7C3AED]/20 to-[#7C3AED]/10 text-white border border-[#7C3AED]/50 shadow-lg shadow-[#7C3AED]/20'
                      : 'bg-white/5 text-gray-400 border border-white/10 hover:bg-white/10 hover:border-white/20'
                  } ${isRecording ? 'opacity-50 cursor-not-allowed' : ''}`}
                >
                  Video & Audio
                </button>
                <button
                  onClick={() => !isRecording && setRecordingMode('audio-only')}
                  disabled={isRecording}
                  className={`flex-1 px-4 py-2.5 rounded-xl text-sm font-medium transition-all backdrop-blur-xl ${
                    recordingMode === 'audio-only'
                      ? 'bg-gradient-to-r from-[#7C3AED]/20 to-[#7C3AED]/10 text-white border border-[#7C3AED]/50 shadow-lg shadow-[#7C3AED]/20'
                      : 'bg-white/5 text-gray-400 border border-white/10 hover:bg-white/10 hover:border-white/20'
                  } ${isRecording ? 'opacity-50 cursor-not-allowed' : ''}`}
                >
                  Audio Only
                </button>
              </div>
            </div>

            {/* Video Quality with glassy dropdown */}
            <div className="space-y-2.5 relative">
              <label className="text-white font-medium text-sm">Video Quality</label>
              <button
                onClick={() => !isRecording && setShowVideoDropdown(!showVideoDropdown)}
                disabled={isRecording}
                className={`w-full backdrop-blur-xl bg-white/5 border border-white/10 text-white px-4 py-3 rounded-xl outline-none transition-all text-sm font-medium text-left flex items-center justify-between ${
                  isRecording
                    ? 'opacity-50 cursor-not-allowed'
                    : 'hover:border-[#7C3AED]/50 hover:bg-white/10 focus:border-[#7C3AED]/50 cursor-pointer'
                }`}
              >
                <span>{videoOptions.find(opt => opt.value === qualitySettings.videoQuality)?.label}</span>
                <ChevronDown className={`w-4 h-4 text-gray-400 transition-transform ${showVideoDropdown ? 'rotate-180' : ''}`} />
              </button>

              {/* Dropdown Menu with glassy design */}
              {showVideoDropdown && !isRecording && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setShowVideoDropdown(false)}
                  />
                  <div className="absolute top-full left-0 right-0 mt-2 backdrop-blur-2xl bg-[#0A0A0A]/95 border border-white/10 rounded-xl shadow-2xl overflow-hidden z-50">
                    <div className="absolute inset-0 bg-gradient-to-br from-white/5 to-transparent pointer-events-none" />
                    {videoOptions.map((option) => (
                      <button
                        key={option.value}
                        onClick={() => {
                          updateQualitySettings({ videoQuality: option.value as any });
                          setShowVideoDropdown(false);
                        }}
                        className={`relative w-full px-4 py-3 text-left text-sm font-medium transition-colors ${
                          qualitySettings.videoQuality === option.value
                            ? 'bg-gradient-to-r from-[#7C3AED]/20 to-[#7C3AED]/10 text-white border-l-2 border-[#7C3AED]'
                            : 'text-gray-300 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            {/* Audio Quality with glassy dropdown */}
            <div className="space-y-2.5 relative">
              <label className="text-white font-medium text-sm">Audio Quality</label>
              <button
                onClick={() => setShowAudioDropdown(!showAudioDropdown)}
                className="w-full backdrop-blur-xl bg-white/5 border border-white/10 text-white px-4 py-3 rounded-xl outline-none hover:border-[#7C3AED]/50 hover:bg-white/10 focus:border-[#7C3AED]/50 transition-all cursor-pointer text-sm font-medium text-left flex items-center justify-between"
              >
                <span>{audioOptions.find(opt => opt.value === qualitySettings.audioQuality)?.label}</span>
                <ChevronDown className={`w-4 h-4 text-gray-400 transition-transform ${showAudioDropdown ? 'rotate-180' : ''}`} />
              </button>

              {/* Dropdown Menu with glassy design */}
              {showAudioDropdown && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setShowAudioDropdown(false)}
                  />
                  <div className="absolute top-full left-0 right-0 mt-2 backdrop-blur-2xl bg-[#0A0A0A]/95 border border-white/10 rounded-xl shadow-2xl overflow-hidden z-50">
                    <div className="absolute inset-0 bg-gradient-to-br from-white/5 to-transparent pointer-events-none" />
                    {audioOptions.map((option) => (
                      <button
                        key={option.value}
                        onClick={() => {
                          updateQualitySettings({ audioQuality: option.value as any });
                          setShowAudioDropdown(false);
                        }}
                        className={`relative w-full px-4 py-3 text-left text-sm font-medium transition-colors ${
                          qualitySettings.audioQuality === option.value
                            ? 'bg-gradient-to-r from-[#7C3AED]/20 to-[#7C3AED]/10 text-white border-l-2 border-[#7C3AED]'
                            : 'text-gray-300 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            {/* Transcript Language with glassy dropdown */}
            <div className="space-y-2.5 relative">
              <label className="text-white font-medium text-sm">Transcript Language</label>
              <button
                onClick={() => setShowLanguageDropdown(!showLanguageDropdown)}
                className="w-full backdrop-blur-xl bg-white/5 border border-white/10 text-white px-4 py-3 rounded-xl outline-none hover:border-[#7C3AED]/50 hover:bg-white/10 focus:border-[#7C3AED]/50 transition-all cursor-pointer text-sm font-medium text-left flex items-center justify-between"
              >
                <span>{languageOptions.find(opt => opt.value === transcriptLanguage)?.label}</span>
                <ChevronDown className={`w-4 h-4 text-gray-400 transition-transform ${showLanguageDropdown ? 'rotate-180' : ''}`} />
              </button>

              {/* Dropdown Menu with glassy design */}
              {showLanguageDropdown && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setShowLanguageDropdown(false)}
                  />
                  <div className="absolute top-full left-0 right-0 mt-2 backdrop-blur-2xl bg-[#0A0A0A]/95 border border-white/10 rounded-xl shadow-2xl overflow-hidden z-50 max-h-60 overflow-y-auto">
                    <div className="absolute inset-0 bg-gradient-to-br from-white/5 to-transparent pointer-events-none" />
                    {languageOptions.map((option) => (
                      <button
                        key={option.value}
                        onClick={() => {
                          setTranscriptLanguage(option.value);
                          setShowLanguageDropdown(false);
                        }}
                        className={`relative w-full px-4 py-3 text-left text-sm font-medium transition-colors ${
                          transcriptLanguage === option.value
                            ? 'bg-gradient-to-r from-[#7C3AED]/20 to-[#7C3AED]/10 text-white border-l-2 border-[#7C3AED]'
                            : 'text-gray-300 hover:bg-white/10 hover:text-white'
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

            {/* All Settings Button with glassy design */}
            <button
              onClick={onOpenAllSettings}
              className="relative w-full group overflow-hidden backdrop-blur-xl bg-gradient-to-r from-[#7C3AED]/20 to-[#7C3AED]/10 hover:from-[#7C3AED]/30 hover:to-[#7C3AED]/20 border border-[#7C3AED]/30 text-white px-5 py-3.5 rounded-xl transition-all flex items-center justify-center gap-2 text-sm font-medium shadow-lg hover:shadow-[#7C3AED]/20"
            >
              {/* Glowing effect on hover */}
              <div className="absolute inset-0 bg-gradient-to-r from-[#7C3AED]/0 via-[#7C3AED]/20 to-[#7C3AED]/0 translate-x-[-200%] group-hover:translate-x-[200%] transition-transform duration-1000" />
              <Settings2 className="w-4 h-4 relative z-10" />
              <span className="relative z-10">All Settings</span>
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
