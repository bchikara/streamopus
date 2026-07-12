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
        className={`fixed right-0 top-0 bottom-0 w-full max-w-md bg-cue-bg/80 backdrop-blur-2xl border-l border-white/[0.08] shadow-cue-panel z-50 overflow-y-auto transition-transform duration-300 ease-out ${
          isOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        {/* Header */}
        <div className="sticky top-0 bg-cue-bg/90 backdrop-blur-xl border-b border-white/[0.08] p-5 flex items-center justify-between z-10">
          <div className="flex items-center gap-3">
            <Settings2 className="w-5 h-5 text-cue-text" />
            <h2 className="text-lg font-bold text-cue-text">Studio Settings</h2>
          </div>
          <button onClick={onClose} className="text-cue-muted hover:text-cue-text transition-colors">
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
              className="w-full bg-transparent text-xl font-bold text-cue-muted outline-none border-none focus:text-cue-text transition-colors"
              placeholder="Untitled Recording"
            />
          </div>

          {/* Recording Type */}
          <div className="space-y-2.5">
            <label className="text-cue-text font-medium text-sm">Recording Type</label>
            <div className="flex gap-2">
              <button
                onClick={() => setRecordingType('audio-video')}
                className={`flex-1 px-4 py-2.5 rounded-cue-lg text-sm font-medium transition-all ${
                  recordingType === 'audio-video'
                    ? 'bg-white/15 text-cue-text border border-white/[0.08]'
                    : 'bg-white/5 text-cue-muted border border-transparent hover:bg-white/10'
                }`}
              >
                Audio & Video
              </button>
              <button
                onClick={() => setRecordingType('audio-only')}
                className={`flex-1 px-4 py-2.5 rounded-cue-lg text-sm font-medium transition-all ${
                  recordingType === 'audio-only'
                    ? 'bg-white/15 text-cue-text border border-white/[0.08]'
                    : 'bg-white/5 text-cue-muted border border-transparent hover:bg-white/10'
                }`}
              >
                Audio only
              </button>
            </div>
          </div>

          {/* Divider */}
          <div className="border-t border-white/[0.08]" />

          {/* Recording Quality Section */}
          <div className="space-y-3">
            <button
              onClick={() => toggleSection('quality')}
              className="w-full flex items-center justify-between text-cue-text hover:text-cue-lime transition-colors"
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
          <div className="border-t border-white/[0.08]" />

          {/* Storage Estimate Section */}
          <div className="space-y-3">
            <button
              onClick={() => toggleSection('storage')}
              className="w-full flex items-center justify-between text-cue-text hover:text-cue-lime transition-colors"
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
          <div className="border-t border-white/[0.08]" />

          {/* Upload Controls Section */}
          <div className="space-y-3">
            <button
              onClick={() => toggleSection('upload')}
              className="w-full flex items-center justify-between text-cue-text hover:text-cue-lime transition-colors"
            >
              <div className="flex items-center gap-2">
                <Upload className="w-4 h-4" />
                <span className="font-medium text-sm">Upload Queue</span>
                {(uploadStats.queued > 0 || uploadStats.uploading > 0) && (
                  <span className="px-2 py-0.5 bg-cue-lime/15 text-cue-lime text-xs font-medium rounded-full">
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
                  uploadSchedule={uploadSchedule}
                  onScheduleChange={setUploadSchedule}
                  onPause={() => {}}
                  onResume={() => {}}
                  onRetryFailed={() => {}}
                  onClearCompleted={() => {}}
                />
              </div>
            )}
          </div>

          {/* Divider */}
          <div className="border-t border-white/[0.08]" />

          {/* Transcription Section */}
          <div className="space-y-3">
            <button
              onClick={() => toggleSection('transcription')}
              className="w-full flex items-center justify-between text-cue-text hover:text-cue-lime transition-colors"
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
                  <label className="text-cue-text font-medium text-sm">Transcript language</label>
                  <div className="relative">
                    <select
                      value={transcriptLanguage}
                      onChange={(e) => setTranscriptLanguage(e.target.value)}
                      className="w-full bg-white/5 text-cue-text px-4 py-3 rounded-cue-lg border border-white/[0.08] outline-none focus:border-cue-lime transition-colors appearance-none cursor-pointer text-sm"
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
                  <label className="text-cue-text font-medium text-sm">Noise reduction</label>
                  <button
                    onClick={() => setNoiseReduction(!noiseReduction)}
                    className={`relative w-14 h-7 rounded-full transition-colors ${
                      noiseReduction ? 'bg-cue-lime' : 'bg-cue-raised'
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
          <button className="w-full bg-white/5 hover:bg-white/10 border border-white/[0.08] text-cue-text px-5 py-3 rounded-cue-lg transition-all flex items-center justify-center gap-2 mt-2 text-sm font-medium">
            <Settings2 className="w-4 h-4" />
            <span>All settings</span>
          </button>
        </div>
      </div>
    </>
  );
}
