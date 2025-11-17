'use client';

import { useState } from 'react';
import { X, Settings2, ChevronDown, ChevronRight, Video, HardDrive, Upload, Mic } from 'lucide-react';
import RecordingQualitySelector, { VideoQuality, AudioQuality } from '../RecordingQualitySelector';
import StorageEstimate from '../StorageEstimate';
import UploadControls, { UploadStats } from '../UploadControls';

interface EnhancedStudioSettingsPanelProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function EnhancedStudioSettingsPanel({ isOpen, onClose }: EnhancedStudioSettingsPanelProps) {
  // Existing settings
  const [recordingType, setRecordingType] = useState<'audio-video' | 'audio-only'>('audio-video');
  const [recordingResolution, setRecordingResolution] = useState('720p');
  const [streamingResolution, setStreamingResolution] = useState('720p');
  const [transcriptLanguage, setTranscriptLanguage] = useState('english');
  const [noiseReduction, setNoiseReduction] = useState(true);
  const [recordingTitle, setRecordingTitle] = useState('Untitled Recording');

  // New recording quality settings
  const [videoQuality, setVideoQuality] = useState<VideoQuality>('high');
  const [audioQuality, setAudioQuality] = useState<AudioQuality>('high');
  const [streamingVideoQuality, setStreamingVideoQuality] = useState<VideoQuality>('medium');
  const [separateQuality, setSeparateQuality] = useState(true);
  const [uploadSchedule, setUploadSchedule] = useState<'always' | 'wifi-only' | 'scheduled'>('always');

  // Expanded sections
  const [expandedSections, setExpandedSections] = useState({
    recording: true,
    quality: true,
    storage: true,
    upload: true,
    transcription: false,
  });

  // Mock upload stats (replace with actual data)
  const uploadStats: UploadStats = {
    queued: 5,
    uploading: 2,
    completed: 15,
    failed: 0,
    uploadSpeed: 1_250_000, // 1.25 MB/s
    paused: false,
    totalSize: 500_000_000, // 500 MB
    uploadedSize: 350_000_000, // 350 MB
  };

  const toggleSection = (section: keyof typeof expandedSections) => {
    setExpandedSections((prev) => ({
      ...prev,
      [section]: !prev[section],
    }));
  };

  if (!isOpen) return null;

  return (
    <>
      {/* Backdrop with blur */}
      <div
        className="fixed inset-0 bg-black/40 backdrop-blur-md z-40 transition-opacity duration-300"
        onClick={onClose}
      />

      {/* Side Panel - Slide from right with glassy effect */}
      <div
        className={`fixed right-0 top-0 bottom-0 w-full max-w-md bg-[#1a1d2e]/80 backdrop-blur-2xl border-l border-white/10 shadow-2xl z-50 overflow-y-auto transition-transform duration-300 ease-out ${
          isOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        {/* Header */}
        <div className="sticky top-0 bg-[#1a1d2e]/90 backdrop-blur-xl border-b border-white/10 p-5 flex items-center justify-between z-10">
          <div className="flex items-center gap-3">
            <Settings2 className="w-5 h-5 text-white" />
            <h2 className="text-lg font-bold text-white">Studio Settings</h2>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-white transition-colors">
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
              className="w-full bg-transparent text-xl font-bold text-gray-400 outline-none border-none focus:text-white transition-colors"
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
                    : 'bg-[#2a2d45] text-gray-400 border border-transparent hover:bg-white/10'
                }`}
              >
                Audio & Video
              </button>
              <button
                onClick={() => setRecordingType('audio-only')}
                className={`flex-1 px-4 py-2.5 rounded-xl text-sm font-medium transition-all ${
                  recordingType === 'audio-only'
                    ? 'bg-white/15 text-white border border-white/20'
                    : 'bg-[#2a2d45] text-gray-400 border border-transparent hover:bg-white/10'
                }`}
              >
                Audio only
              </button>
            </div>
          </div>

          {/* Divider */}
          <div className="border-t border-white/10" />

          {/* Recording Quality Section */}
          <div className="space-y-3">
            <button
              onClick={() => toggleSection('quality')}
              className="w-full flex items-center justify-between text-white hover:text-purple-400 transition-colors"
            >
              <div className="flex items-center gap-2">
                <Video className="w-4 h-4" />
                <span className="font-medium text-sm">Recording Quality</span>
              </div>
              {expandedSections.quality ? (
                <ChevronDown className="w-4 h-4" />
              ) : (
                <ChevronRight className="w-4 h-4" />
              )}
            </button>

            {expandedSections.quality && (
              <div className="pl-1">
                <RecordingQualitySelector
                  videoQuality={videoQuality}
                  audioQuality={audioQuality}
                  streamingVideoQuality={streamingVideoQuality}
                  separateQuality={separateQuality}
                  onVideoQualityChange={setVideoQuality}
                  onAudioQualityChange={setAudioQuality}
                  onStreamingVideoQualityChange={setStreamingVideoQuality}
                  onSeparateQualityChange={setSeparateQuality}
                />
              </div>
            )}
          </div>

          {/* Divider */}
          <div className="border-t border-white/10" />

          {/* Storage Estimate Section */}
          <div className="space-y-3">
            <button
              onClick={() => toggleSection('storage')}
              className="w-full flex items-center justify-between text-white hover:text-purple-400 transition-colors"
            >
              <div className="flex items-center gap-2">
                <HardDrive className="w-4 h-4" />
                <span className="font-medium text-sm">Storage Estimate</span>
              </div>
              {expandedSections.storage ? (
                <ChevronDown className="w-4 h-4" />
              ) : (
                <ChevronRight className="w-4 h-4" />
              )}
            </button>

            {expandedSections.storage && (
              <div className="pl-1">
                <StorageEstimate
                  videoQuality={videoQuality}
                  audioQuality={audioQuality}
                  participants={3} // Replace with actual participant count
                  estimatedDuration={60} // Replace with actual duration
                  separateStreams={true}
                />
              </div>
            )}
          </div>

          {/* Divider */}
          <div className="border-t border-white/10" />

          {/* Upload Controls Section */}
          <div className="space-y-3">
            <button
              onClick={() => toggleSection('upload')}
              className="w-full flex items-center justify-between text-white hover:text-purple-400 transition-colors"
            >
              <div className="flex items-center gap-2">
                <Upload className="w-4 h-4" />
                <span className="font-medium text-sm">Upload Queue</span>
                {(uploadStats.queued > 0 || uploadStats.uploading > 0) && (
                  <span className="px-2 py-0.5 bg-purple-500/20 text-purple-300 text-xs font-medium rounded-full">
                    {uploadStats.queued + uploadStats.uploading}
                  </span>
                )}
              </div>
              {expandedSections.upload ? (
                <ChevronDown className="w-4 h-4" />
              ) : (
                <ChevronRight className="w-4 h-4" />
              )}
            </button>

            {expandedSections.upload && (
              <div className="pl-1">
                <UploadControls
                  stats={uploadStats}
                  onPause={() => console.log('Pause uploads')}
                  onResume={() => console.log('Resume uploads')}
                  onRetryFailed={() => console.log('Retry failed')}
                  onClearCompleted={() => console.log('Clear completed')}
                  uploadSchedule={uploadSchedule}
                  onScheduleChange={setUploadSchedule}
                />
              </div>
            )}
          </div>

          {/* Divider */}
          <div className="border-t border-white/10" />

          {/* Transcription Section */}
          <div className="space-y-3">
            <button
              onClick={() => toggleSection('transcription')}
              className="w-full flex items-center justify-between text-white hover:text-purple-400 transition-colors"
            >
              <div className="flex items-center gap-2">
                <Mic className="w-4 h-4" />
                <span className="font-medium text-sm">Transcription</span>
              </div>
              {expandedSections.transcription ? (
                <ChevronDown className="w-4 h-4" />
              ) : (
                <ChevronRight className="w-4 h-4" />
              )}
            </button>

            {expandedSections.transcription && (
              <div className="pl-1 space-y-2.5">
                {/* Transcript Language */}
                <div className="space-y-2.5">
                  <label className="text-white font-medium text-sm">Transcript language</label>
                  <div className="relative">
                    <select
                      value={transcriptLanguage}
                      onChange={(e) => setTranscriptLanguage(e.target.value)}
                      className="w-full bg-[#2a2d45] text-white px-4 py-3 rounded-xl border border-white/10 outline-none focus:border-purple-500 transition-colors appearance-none cursor-pointer text-sm"
                    >
                      <option value="english">English</option>
                      <option value="spanish">Spanish</option>
                      <option value="french">French</option>
                      <option value="german">German</option>
                      <option value="hindi">Hindi</option>
                    </select>
                    <ChevronDown className="absolute right-4 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
                  </div>
                </div>

                {/* Noise Reduction */}
                <div className="flex items-center justify-between">
                  <label className="text-white font-medium text-sm">Noise reduction</label>
                  <button
                    onClick={() => setNoiseReduction(!noiseReduction)}
                    className={`relative w-14 h-7 rounded-full transition-colors ${
                      noiseReduction ? 'bg-[#8b5cf6]' : 'bg-gray-600'
                    }`}
                  >
                    <div
                      className={`absolute top-0.5 w-6 h-6 bg-white rounded-full transition-transform ${
                        noiseReduction ? 'right-0.5' : 'left-0.5'
                      }`}
                    />
                  </button>
                </div>
              </div>
            )}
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
