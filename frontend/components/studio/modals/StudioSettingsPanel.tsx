'use client';

import { useState } from 'react';
import { X, Settings2, ChevronDown } from 'lucide-react';

interface StudioSettingsPanelProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function StudioSettingsPanel({ isOpen, onClose }: StudioSettingsPanelProps) {
  const [recordingType, setRecordingType] = useState<'audio-video' | 'audio-only'>('audio-video');
  const [recordingResolution, setRecordingResolution] = useState('720p');
  const [streamingResolution, setStreamingResolution] = useState('720p');
  const [transcriptLanguage, setTranscriptLanguage] = useState('english');
  const [noiseReduction, setNoiseReduction] = useState(true);
  const [recordingTitle, setRecordingTitle] = useState('Untitled Recording');

  if (!isOpen) return null;

  return (
    <>
      {/* Backdrop with blur */}
      <div
        className="fixed inset-0 bg-black/40 backdrop-blur-md z-40 transition-opacity duration-300"
        onClick={onClose}
      />

      {/* Side Panel - Slide from right with glassy effect */}
      <div className={`fixed right-0 top-0 bottom-0 w-full max-w-md bg-[#1E1C1A]/80 backdrop-blur-2xl border-l border-white/10 shadow-2xl z-50 overflow-y-auto transition-transform duration-300 ease-out ${
        isOpen ? 'translate-x-0' : 'translate-x-full'
      }`}>
        {/* Header */}
        <div className="sticky top-0 bg-[#1E1C1A]/90 backdrop-blur-xl border-b border-white/10 p-5 flex items-center justify-between z-10">
          <div className="flex items-center gap-3">
            <Settings2 className="w-5 h-5 text-white" />
            <h2 className="text-lg font-bold text-white">Studio Settings</h2>
          </div>
          <button
            onClick={onClose}
            className="text-cue-muted hover:text-white transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-5">
          {/* Recording Title */}
          <div>
            <input
              type="text"
              value={recordingTitle}
              onChange={(e) => setRecordingTitle(e.target.value)}
              className="w-full bg-transparent text-xl font-bold text-cue-muted outline-none border-none focus:text-white transition-colors"
              placeholder="Untitled Recording"
            />
          </div>

          {/* Recording Type */}
          <div className="space-y-2.5">
            <label className="text-white font-medium text-sm">Recording Type</label>
            <div className="flex gap-2">
              <button
                onClick={() => setRecordingType('audio-video')}
                className={`flex-1 px-4 py-2.5 rounded-xl text-sm font-medium transition-all ${
                  recordingType === 'audio-video'
                    ? 'bg-white/15 text-white border border-white/20'
                    : 'bg-[#2a2d45] text-cue-muted border border-transparent hover:bg-white/10'
                }`}
              >
                Audio & Video
              </button>
              <button
                onClick={() => setRecordingType('audio-only')}
                className={`flex-1 px-4 py-2.5 rounded-xl text-sm font-medium transition-all ${
                  recordingType === 'audio-only'
                    ? 'bg-white/15 text-white border border-white/20'
                    : 'bg-[#2a2d45] text-cue-muted border border-transparent hover:bg-white/10'
                }`}
              >
                Audio only
              </button>
            </div>
          </div>

          {/* Recording Resolution */}
          <div className="space-y-2.5">
            <label className="text-white font-medium text-sm">Recording resolution</label>
            <div className="relative">
              <select
                value={recordingResolution}
                onChange={(e) => setRecordingResolution(e.target.value)}
                className="w-full bg-[#2a2d45] text-white px-4 py-3 rounded-xl border border-white/10 outline-none focus:border-cue-lime/40 transition-colors appearance-none cursor-pointer text-sm"
              >
                <option value="1080p">1080p HD</option>
                <option value="720p">720p HD</option>
                <option value="480p">480p SD</option>
              </select>
              <ChevronDown className="absolute right-4 top-1/2 -translate-y-1/2 w-4 h-4 text-cue-muted pointer-events-none" />
            </div>
          </div>

          {/* Streaming Resolution */}
          <div className="space-y-2.5">
            <label className="text-white font-medium text-sm">Streaming resolution</label>
            <div className="relative">
              <select
                value={streamingResolution}
                onChange={(e) => setStreamingResolution(e.target.value)}
                className="w-full bg-[#2a2d45] text-white px-4 py-3 rounded-xl border border-white/10 outline-none focus:border-cue-lime/40 transition-colors appearance-none cursor-pointer text-sm"
              >
                <option value="1080p">1080p HD</option>
                <option value="720p">720p HD</option>
                <option value="480p">480p SD</option>
              </select>
              <ChevronDown className="absolute right-4 top-1/2 -translate-y-1/2 w-4 h-4 text-cue-muted pointer-events-none" />
            </div>
          </div>

          {/* Transcript Language */}
          <div className="space-y-2.5">
            <label className="text-white font-medium text-sm">Transcript language</label>
            <div className="relative">
              <select
                value={transcriptLanguage}
                onChange={(e) => setTranscriptLanguage(e.target.value)}
                className="w-full bg-[#2a2d45] text-white px-4 py-3 rounded-xl border border-white/10 outline-none focus:border-cue-lime/40 transition-colors appearance-none cursor-pointer text-sm"
              >
                <option value="english">English</option>
                <option value="spanish">Spanish</option>
                <option value="french">French</option>
                <option value="german">German</option>
                <option value="hindi">Hindi</option>
              </select>
              <ChevronDown className="absolute right-4 top-1/2 -translate-y-1/2 w-4 h-4 text-cue-muted pointer-events-none" />
            </div>
          </div>

          {/* Noise Reduction */}
          <div className="flex items-center justify-between">
            <label className="text-white font-medium text-sm">Noise reduction</label>
            <button
              onClick={() => setNoiseReduction(!noiseReduction)}
              className={`relative w-14 h-7 rounded-full transition-colors ${
                noiseReduction ? 'bg-[#8b5cf6]' : 'bg-white/20'
              }`}
            >
              <div
                className={`absolute top-0.5 w-6 h-6 bg-white rounded-full transition-transform ${
                  noiseReduction ? 'right-0.5' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          {/* All Settings Button */}
          <button className="w-full bg-[#2a2d45] hover:bg-white/10 border border-white/10 text-white px-5 py-3 rounded-xl transition-all flex items-center justify-center gap-2 mt-2 text-sm font-medium">
            <Settings2 className="w-4 h-4" />
            <span>All settings</span>
          </button>
        </div>
      </div>
    </>
  );
}
