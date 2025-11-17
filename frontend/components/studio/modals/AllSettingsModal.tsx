'use client';

import { useState, useEffect } from 'react';
import { X, Video, Sliders, Palette, Radio, Disc, Zap, Mic, Volume2, ChevronDown, Info, Upload, HardDrive, Wifi, Play, Pause, RotateCcw, CheckCircle, AlertTriangle, Clock, Loader2, Settings2, Circle, Square, Gauge } from 'lucide-react';
import { useRecording } from '@/contexts/RecordingContext';
import { useResilientStudio as useStudio } from '@/contexts/ResilientStudioContext';
import { RecordingQualityIndicator } from '../RecordingQualityIndicator';
import type { ChunkDetail } from '@/lib/upload/UploadQueueManager';
import type { Recording } from '@/contexts/RecordingContext';

interface AllSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type TabType = 'recording' | 'upload-queue' | 'general' | 'design' | 'live-stream' | 'advanced';

export default function AllSettingsModal({ isOpen, onClose }: AllSettingsModalProps) {
  // Use recording context
  const {
    isRecording,
    recordingState,
    currentSession,
    currentRecording,
    recordingMode,
    qualitySettings,
    updateQualitySettings,
    uploadTiming,
    setUploadTiming,
    uploadStats,
    pauseUploads,
    resumeUploads,
    retryFailedUploads,
    clearCompletedUploads,
    getAllUploadChunks,
    getAllUploadRecordings,
    startRecording,
    stopRecording,
    pauseRecording,
    resumeRecording,
    getRecordingDuration,
    getTotalSize,
  } = useRecording();

  // Get studio context for streams and role
  const {
    localStream,
    screenStream,
    audioStream,
    role
  } = useStudio();

  const [activeTab, setActiveTab] = useState<TabType>('recording');
  const [uploadPaused, setUploadPaused] = useState(false);
  const [chunks, setChunks] = useState<ChunkDetail[]>([]);
  const [recordings, setRecordings] = useState<Recording[]>([]);
  const [loadingChunks, setLoadingChunks] = useState(false);

  // Recording control states
  const [duration, setDuration] = useState(0);
  const [isStarting, setIsStarting] = useState(false);
  const [showQualityIndicator, setShowQualityIndicator] = useState(true);

  // Load chunks and recordings when upload-queue tab is active
  useEffect(() => {
    if (activeTab === 'upload-queue' && isOpen) {
      const loadData = async () => {
        setLoadingChunks(true);
        try {
          const [allChunks, allRecordings] = await Promise.all([
            getAllUploadChunks(),
            getAllUploadRecordings()
          ]);
          setChunks(allChunks);

          // CRITICAL: Filter out ghost recordings with 0 chunks (from old closure bug)
          const validRecordings = allRecordings.filter(rec => rec.chunkIds.length > 0);
          console.log('[AllSettingsModal] Filtered recordings:', {
            total: allRecordings.length,
            valid: validRecordings.length,
            ghostCount: allRecordings.length - validRecordings.length
          });
          setRecordings(validRecordings);
        } catch (error) {
          console.error('Failed to load upload data:', error);
        } finally {
          setLoadingChunks(false);
        }
      };
      loadData();

      // Refresh data every 2 seconds when tab is active
      const interval = setInterval(loadData, 2000);
      return () => clearInterval(interval);
    }
  }, [activeTab, isOpen, uploadStats, getAllUploadChunks, getAllUploadRecordings]);

  // Update duration every second when recording
  useEffect(() => {
    if (recordingState === 'recording') {
      setDuration(getRecordingDuration());
      const interval = setInterval(() => {
        setDuration(getRecordingDuration());
      }, 1000);
      return () => clearInterval(interval);
    } else if (recordingState === 'paused' || recordingState === 'stopped') {
      setDuration(getRecordingDuration());
    } else {
      setDuration(0);
    }
  }, [recordingState, currentSession, getRecordingDuration]);

  // Utility functions
  const formatDuration = (ms: number) => {
    const totalSeconds = Math.floor(ms / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    if (hours > 0) {
      return `${hours}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
    }
    return `${minutes}:${seconds.toString().padStart(2, '0')}`;
  };

  const formatSize = (bytes: number) => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(2)} ${sizes[i]}`;
  };

  const formatSpeed = (bytesPerSecond: number) => {
    const mbps = bytesPerSecond / (1024 * 1024);
    if (mbps < 0.1) {
      return `${(bytesPerSecond / 1024).toFixed(1)} KB/s`;
    }
    return `${mbps.toFixed(2)} MB/s`;
  };

  // Handle start recording
  const handleStart = async () => {
    try {
      setIsStarting(true);
      const streams: any = {};
      if (recordingMode === 'audio-video') {
        if (localStream) streams.camera = localStream;
        if (screenStream) streams.screen = screenStream;
      }
      if (audioStream) streams.audio = audioStream;
      if (Object.keys(streams).length === 0) {
        throw new Error('No streams available to record. Please enable camera/audio first.');
      }
      await startRecording(streams);
    } catch (error) {
      console.error('Failed to start recording:', error);
      alert(error instanceof Error ? error.message : 'Failed to start recording');
    } finally {
      setIsStarting(false);
    }
  };

  // Handle stop recording
  const handleStop = async () => {
    try {
      await stopRecording();
    } catch (error) {
      console.error('Failed to stop recording:', error);
      alert('Failed to stop recording');
    }
  };

  const totalSize = getTotalSize();

  if (!isOpen) return null;

  const tabs = [
    { id: 'recording', label: 'Recording', icon: Disc },
    { id: 'upload-queue', label: 'Upload Queue', icon: Upload },
    { id: 'general', label: 'General', icon: Sliders },
    { id: 'design', label: 'Design', icon: Palette },
    { id: 'live-stream', label: 'Live Stream', icon: Radio },
    { id: 'advanced', label: 'Advanced', icon: Zap },
  ] as const;

  return (
    <>
      {/* Backdrop with enhanced blur */}
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-lg z-50 transition-opacity duration-300"
        onClick={onClose}
      />

      {/* Modal with glassmorphism */}
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
        <div
          className="w-full max-w-5xl h-[85vh] backdrop-blur-2xl bg-gradient-to-br from-[#0A0A0A]/95 via-[#1a1a1a]/90 to-[#0A0A0A]/95 rounded-2xl shadow-2xl border border-white/10 pointer-events-auto overflow-hidden flex"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Glassy overlay */}
          <div className="absolute inset-0 bg-gradient-to-br from-white/5 to-transparent pointer-events-none" />

          {/* Sidebar with glassmorphism */}
          <div className="relative w-64 backdrop-blur-xl bg-[#0f1119]/80 border-r border-white/10 flex flex-col">
            {/* Header */}
            <div className="p-6 border-b border-white/10">
              <div className="flex items-center gap-3 mb-2">
                <div className="p-2 rounded-lg bg-[#7C3AED]/10 border border-[#7C3AED]/20">
                  <Settings2 className="w-5 h-5 text-[#7C3AED]" />
                </div>
                <h2 className="text-2xl font-bold text-white">Settings</h2>
              </div>
              <p className="text-sm text-gray-400">Customize your studio</p>
            </div>

            {/* Tabs */}
            <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;

                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id as TabType)}
                    className={`relative w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-all overflow-hidden ${
                      isActive
                        ? 'bg-gradient-to-r from-[#7C3AED]/20 to-[#7C3AED]/10 text-white border border-[#7C3AED]/30 shadow-lg'
                        : 'text-gray-400 hover:bg-white/5 hover:text-white'
                    }`}
                  >
                    {isActive && (
                      <div className="absolute inset-0 bg-gradient-to-r from-[#7C3AED]/10 to-transparent animate-pulse" />
                    )}
                    <Icon className={`w-5 h-5 relative z-10 ${isActive ? 'text-[#7C3AED]' : ''}`} />
                    <span className="relative z-10">{tab.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Footer */}
            <div className="p-4 border-t border-white/10">
              <div className="text-xs text-gray-500">
                <p>Opus Studio v1.0</p>
                <p className="mt-1">Settings saved automatically</p>
              </div>
            </div>
          </div>

          {/* Content */}
          <div className="relative flex-1 flex flex-col">
            {/* Header with glassy effect */}
            <div className="flex items-center justify-between p-6 border-b border-white/10 backdrop-blur-xl bg-[#0A0A0A]/60">
              <div>
                <h3 className="text-xl font-bold text-white capitalize">
                  {tabs.find(t => t.id === activeTab)?.label}
                </h3>
                <p className="text-sm text-gray-400 mt-0.5">
                  {activeTab === 'recording' && 'Configure recording and streaming quality settings'}
                  {activeTab === 'upload-queue' && 'Manage upload queue and monitor progress'}
                  {activeTab === 'general' && 'General studio preferences'}
                  {activeTab === 'design' && 'Customize the look and feel'}
                  {activeTab === 'live-stream' && 'Live streaming configuration'}
                  {activeTab === 'advanced' && 'Advanced features and debugging'}
                </p>
              </div>
              <button
                onClick={onClose}
                className="text-gray-400 hover:text-white transition-colors p-2 hover:bg-white/10 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Content Area */}
            <div className="flex-1 overflow-y-auto p-6">
              {/* Recording Tab */}
              {activeTab === 'recording' && (
                <div className="space-y-6 max-w-3xl">
                  {/* Active Recording Status - NEW SECTION */}
                  {(isRecording || recordingState === 'paused' || recordingState === 'stopped') && (
                    <div className="space-y-4 backdrop-blur-xl bg-white/5 border border-white/10 rounded-xl p-5">
                      {/* Status Header with Animated Dot */}
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div className="relative">
                            <div className={`w-3 h-3 rounded-full ${
                              recordingState === 'recording' ? 'bg-red-500' :
                              recordingState === 'paused' ? 'bg-yellow-500' :
                              'bg-gray-500'
                            }`} />
                            {recordingState === 'recording' && (
                              <>
                                <div className="absolute inset-0 w-3 h-3 rounded-full bg-red-500 animate-ping" />
                                <div className="absolute inset-0 w-3 h-3 rounded-full bg-red-400 animate-pulse" />
                              </>
                            )}
                          </div>
                          <div>
                            <h4 className="text-white font-semibold">
                              {recordingState === 'recording' ? '🔴 Recording' :
                               recordingState === 'paused' ? '⏸️ Paused' :
                               '⏹️ Recording Stopped'}
                            </h4>
                            {recordingState === 'recording' && (
                              <div className="text-xs text-white/40 animate-pulse">Live</div>
                            )}
                          </div>
                        </div>

                        {/* Quality Indicator Toggle */}
                        {recordingState === 'recording' && (
                          <button
                            onClick={() => setShowQualityIndicator(!showQualityIndicator)}
                            className="p-1.5 hover:bg-white/5 rounded transition-colors"
                          >
                            <Gauge className={`w-4 h-4 ${showQualityIndicator ? 'text-[#7C3AED]' : 'text-white/60'}`} />
                          </button>
                        )}
                      </div>

                      {/* Recording Title */}
                      {currentRecording && (
                        <div className="text-sm p-2 rounded bg-white/5">
                          <span className="text-white/40">Title: </span>
                          <span className="text-white font-medium">{currentRecording.title}</span>
                        </div>
                      )}

                      {/* Stats Grid */}
                      <div className="grid grid-cols-2 gap-3">
                        {/* Duration */}
                        <div className="flex items-center gap-3 bg-white/5 p-3 rounded-lg border border-white/10">
                          <div className="p-2 rounded-lg bg-red-500/20">
                            <Clock className="w-5 h-5 text-red-400" />
                          </div>
                          <div>
                            <div className="text-white/40 text-xs">Duration</div>
                            <div className="text-white font-bold text-lg">{formatDuration(duration)}</div>
                          </div>
                        </div>

                        {/* Size */}
                        <div className="flex items-center gap-3 bg-white/5 p-3 rounded-lg border border-white/10">
                          <div className="p-2 rounded-lg bg-blue-500/20">
                            <HardDrive className="w-5 h-5 text-blue-400" />
                          </div>
                          <div>
                            <div className="text-white/40 text-xs">Size</div>
                            <div className="text-white font-bold text-lg">{formatSize(totalSize)}</div>
                          </div>
                        </div>
                      </div>

                      {/* Mode & Upload Info */}
                      <div className="flex gap-3 text-xs">
                        <div>
                          <span className="text-white/40">Mode: </span>
                          <span className="text-white">
                            {recordingMode === 'audio-video' ? 'Video + Audio' : 'Audio Only'}
                          </span>
                        </div>
                        <div>
                          <span className="text-white/40">Upload: </span>
                          <span className="text-white">
                            {uploadTiming === 'during' ? 'During Stream' : 'After Session'}
                          </span>
                        </div>
                      </div>

                      {/* Upload Speed */}
                      {(uploadStats.uploading > 0 || uploadStats.uploadSpeed > 0) && (
                        <div className="flex items-center gap-3 p-3 bg-purple-500/10 border border-purple-500/20 rounded-lg">
                          <div className="p-2 rounded-lg bg-purple-500/20">
                            <Zap className="w-5 h-5 text-purple-400 animate-pulse" />
                          </div>
                          <div>
                            <div className="text-xs text-purple-200/60">Upload Speed</div>
                            <div className="text-lg font-bold text-purple-200">{formatSpeed(uploadStats.uploadSpeed)}</div>
                          </div>
                        </div>
                      )}

                      {/* Quality Indicator */}
                      {showQualityIndicator && recordingState === 'recording' && (
                        <RecordingQualityIndicator />
                      )}

                      {/* Control Buttons */}
                      <div className="flex gap-2">
                        {/* ✅ SECURITY: Only host can control recording */}
                        {role === 'host' && (
                          <>
                            {recordingState === 'idle' && (
                              <button
                                onClick={handleStart}
                                disabled={isStarting}
                                className="flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-red-600 hover:bg-red-700 text-white font-medium transition-all disabled:opacity-50"
                              >
                                {isStarting ? (
                                  <>
                                    <Loader2 className="w-5 h-5 animate-spin" />
                                    Starting...
                                  </>
                                ) : (
                                  <>
                                    <Circle className="w-5 h-5 fill-current" />
                                    Start Recording
                                  </>
                                )}
                              </button>
                            )}

                            {recordingState === 'recording' && (
                              <>
                                {/* Removed Pause button for distributed recording */}
                                <button
                                  onClick={handleStop}
                                  className="flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-gray-600 hover:bg-gray-700 text-white font-medium transition-all"
                                >
                                  <Square className="w-5 h-5" />
                                  Stop Recording
                                </button>
                              </>
                            )}

                            {recordingState === 'paused' && (
                              <>
                                {/* Removed Resume button for distributed recording */}
                                <button
                                  onClick={handleStop}
                                  className="flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-gray-600 hover:bg-gray-700 text-white font-medium transition-all"
                                >
                                  <Square className="w-5 h-5" />
                                  Stop Recording
                                </button>
                              </>
                            )}
                          </>
                        )}

                        {/* Show message for non-hosts */}
                        {role !== 'host' && recordingState !== 'idle' && (
                          <div className="flex-1 px-4 py-3 rounded-xl bg-gray-800/50 border border-gray-700 text-gray-400 text-sm text-center">
                            Recording controls are only available to the host
                          </div>
                        )}

                        {role !== 'host' && recordingState === 'idle' && (
                          <div className="flex-1 px-4 py-3 rounded-xl bg-gray-800/50 border border-gray-700 text-gray-400 text-sm text-center">
                            Only the host can start recording
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Recording Indicator */}
                  {isRecording && (
                    <div className="relative backdrop-blur-xl bg-gradient-to-r from-red-500/10 to-[#7C3AED]/10 border border-red-500/30 rounded-xl p-4 overflow-hidden">
                      <div className="absolute inset-0 bg-gradient-to-r from-red-500/5 to-[#7C3AED]/5 animate-pulse" />
                      <div className="relative flex items-center gap-2 text-sm text-red-300">
                        <div className="w-2 h-2 bg-red-500 rounded-full animate-pulse shadow-lg shadow-red-500/50" />
                        <AlertTriangle className="w-4 h-4" />
                        <span className="font-medium">Recording in progress - Quality settings are locked</span>
                      </div>
                    </div>
                  )}

                  {/* Info Banner */}
                  <div className="relative backdrop-blur-xl bg-gradient-to-r from-[#7C3AED]/10 to-[#7C3AED]/5 border border-[#7C3AED]/20 rounded-xl p-4 overflow-hidden">
                    <div className="absolute inset-0 bg-gradient-to-br from-white/5 to-transparent pointer-events-none" />
                    <div className="relative flex items-center gap-2 text-sm text-[#7C3AED]">
                      <HardDrive className="w-4 h-4" />
                      <span>Bandwidth savings: <strong>Up to 80% less upload during streaming!</strong> We always stream at lower quality and record at maximum quality.</span>
                    </div>
                  </div>

                  {/* Streaming Quality */}
                  <div className="space-y-3">
                    <label className="text-white font-medium flex items-center gap-2">
                      <Wifi className="w-4 h-4 text-[#7C3AED]" />
                      Streaming Quality (Live Preview)
                    </label>
                    <div className="grid grid-cols-3 gap-3">
                      {['480p', '720p', '1080p'].map((quality) => (
                        <button
                          key={quality}
                          onClick={() => !isRecording && updateQualitySettings({ streamingQuality: quality as any })}
                          disabled={isRecording}
                          className={`px-4 py-3 rounded-xl text-sm font-medium transition-all backdrop-blur-xl ${
                            qualitySettings.streamingQuality === quality
                              ? 'bg-gradient-to-r from-[#7C3AED]/20 to-[#7C3AED]/10 text-white border border-[#7C3AED]/50 shadow-lg shadow-[#7C3AED]/20'
                              : 'bg-white/5 border border-white/10 text-gray-400 hover:bg-white/10 hover:text-white'
                          } ${isRecording ? 'opacity-50 cursor-not-allowed' : ''}`}
                        >
                          {quality}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Recording Quality */}
                  <div className="space-y-3">
                    <label className="text-white font-medium flex items-center gap-2">
                      <Video className="w-4 h-4 text-[#7C3AED]" />
                      Recording Quality (Saved Files)
                    </label>
                    <div className="grid grid-cols-2 gap-3">
                      {['480p', '720p', '1080p', '4k'].map((quality) => (
                        <button
                          key={quality}
                          onClick={() => !isRecording && updateQualitySettings({ videoQuality: quality as any })}
                          disabled={isRecording}
                          className={`px-4 py-4 rounded-xl text-left transition-all backdrop-blur-xl ${
                            qualitySettings.videoQuality === quality
                              ? 'bg-gradient-to-r from-[#7C3AED]/20 to-[#7C3AED]/10 text-white border border-[#7C3AED]/50 shadow-lg shadow-[#7C3AED]/20'
                              : 'bg-white/5 border border-white/10 text-gray-400 hover:bg-white/10 hover:text-white'
                          } ${isRecording ? 'opacity-50 cursor-not-allowed' : ''}`}
                        >
                          <div className="font-medium">{quality.toUpperCase()}</div>
                          <div className="text-xs text-gray-500 mt-1">
                            {quality === '480p' && '0.5 GB/hour'}
                            {quality === '720p' && '1.1 GB/hour'}
                            {quality === '1080p' && '2.2 GB/hour'}
                            {quality === '4k' && '8.5 GB/hour'}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Audio Quality */}
                  <div className="space-y-3">
                    <label className="text-white font-medium flex items-center gap-2">
                      <Mic className="w-4 h-4 text-[#7C3AED]" />
                      Audio Quality
                    </label>
                    <div className="grid grid-cols-2 gap-3">
                      {[
                        { value: 'voice', label: 'Voice', bitrate: '64 kbps' },
                        { value: 'high', label: 'High', bitrate: '192 kbps' },
                        { value: 'maximum', label: 'Maximum', bitrate: '320 kbps' },
                        { value: 'lossless', label: 'Lossless', bitrate: '1.5 Mbps' },
                      ].map((option) => (
                        <button
                          key={option.value}
                          onClick={() => updateQualitySettings({ audioQuality: option.value as any })}
                          className={`px-4 py-4 rounded-xl text-left transition-all backdrop-blur-xl ${
                            qualitySettings.audioQuality === option.value
                              ? 'bg-gradient-to-r from-[#7C3AED]/20 to-[#7C3AED]/10 text-white border border-[#7C3AED]/50 shadow-lg shadow-[#7C3AED]/20'
                              : 'bg-white/5 border border-white/10 text-gray-400 hover:bg-white/10 hover:text-white'
                          }`}
                        >
                          <div className="font-medium">{option.label}</div>
                          <div className="text-xs text-gray-500 mt-1">{option.bitrate}</div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Audio Enhancements */}
                  <div className="space-y-4 backdrop-blur-xl bg-white/5 border border-white/10 rounded-xl p-5">
                    <h4 className="text-white font-medium flex items-center gap-2">
                      <Volume2 className="w-4 h-4 text-[#7C3AED]" />
                      Audio Enhancements
                    </h4>

                    <div className="flex items-center justify-between">
                      <div>
                        <label className="text-white font-medium text-sm">Auto Volume Control</label>
                        <p className="text-xs text-gray-400 mt-0.5">
                          Automatically balance volume levels
                        </p>
                      </div>
                      <button
                        onClick={() => updateQualitySettings({ autoVolume: !qualitySettings.autoVolume })}
                        className={`relative w-14 h-7 rounded-full transition-colors ${
                          qualitySettings.autoVolume ? 'bg-[#7C3AED]' : 'bg-gray-600'
                        }`}
                      >
                        <div
                          className={`absolute top-0.5 w-6 h-6 bg-white rounded-full transition-transform shadow-lg ${
                            qualitySettings.autoVolume ? 'right-0.5' : 'left-0.5'
                          }`}
                        />
                      </button>
                    </div>

                    <div className="flex items-center justify-between">
                      <div>
                        <label className="text-white font-medium text-sm">Noise Reduction</label>
                        <p className="text-xs text-gray-400 mt-0.5">
                          Remove background noise
                        </p>
                      </div>
                      <button
                        onClick={() => updateQualitySettings({ noiseReduction: !qualitySettings.noiseReduction })}
                        className={`relative w-14 h-7 rounded-full transition-colors ${
                          qualitySettings.noiseReduction ? 'bg-[#7C3AED]' : 'bg-gray-600'
                        }`}
                      >
                        <div
                          className={`absolute top-0.5 w-6 h-6 bg-white rounded-full transition-transform shadow-lg ${
                            qualitySettings.noiseReduction ? 'right-0.5' : 'left-0.5'
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  {/* Upload Timing */}
                  <div className="backdrop-blur-xl bg-white/5 border border-white/10 rounded-xl p-5">
                    <h4 className="text-white font-medium flex items-center gap-2 mb-4">
                      <Upload className="w-5 h-5 text-[#7C3AED]" />
                      Upload Timing
                    </h4>

                    <div className="space-y-2">
                      {[
                        { value: 'during', label: 'During Stream', desc: 'Upload recordings continuously as you record', recommended: true },
                        { value: 'after', label: 'After Session Ends', desc: 'Upload all recordings when you leave the session (solo only)', recommended: false },
                      ].map((option) => (
                        <button
                          key={option.value}
                          onClick={() => setUploadTiming(option.value as 'during' | 'after')}
                          className={`w-full px-4 py-3 rounded-xl text-left transition-all backdrop-blur-xl ${
                            uploadTiming === option.value
                              ? 'bg-gradient-to-r from-[#7C3AED]/20 to-[#7C3AED]/10 text-white border border-[#7C3AED]/50 shadow-lg shadow-[#7C3AED]/20'
                              : 'bg-[#0f1119]/50 border border-white/10 text-gray-400 hover:bg-white/10 hover:text-white'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-sm">{option.label}</span>
                            {option.recommended && (
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#7C3AED]/30 text-[#7C3AED] border border-[#7C3AED]/50">
                                DEFAULT
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-gray-500 mt-0.5">{option.desc}</div>
                        </button>
                      ))}
                    </div>

                    {/* Info note about distributed recordings */}
                    <div className="mt-3 text-xs text-gray-400 bg-white/5 border border-white/10 rounded-lg p-3">
                      <span className="text-[#7C3AED] font-medium">Note:</span> Distributed recordings (with multiple participants) always upload during recording, regardless of this setting.
                    </div>
                  </div>

                  <div className="relative backdrop-blur-xl bg-blue-500/10 border border-blue-500/20 rounded-xl p-5 overflow-hidden">
                    <div className="absolute inset-0 bg-gradient-to-br from-white/5 to-transparent pointer-events-none" />
                    <div className="relative flex items-start gap-3">
                      <Info className="w-5 h-5 text-blue-400 flex-shrink-0 mt-0.5" />
                      <div className="text-sm text-blue-300">
                        <p className="font-medium">Recordings saved locally first</p>
                        <p className="text-blue-400 mt-1">
                          Your recordings are always saved to your browser first, then uploaded based on your timing preference. This ensures you never lose data, even if your connection drops.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Upload Queue Tab */}
              {activeTab === 'upload-queue' && (
                <div className="space-y-6 max-w-3xl">
                  {/* Queue Stats Header */}
                  <div className="backdrop-blur-xl bg-white/5 border border-white/10 rounded-xl p-5">
                    <div className="flex items-center justify-between mb-4">
                      <h4 className="text-white font-medium flex items-center gap-2">
                        <Upload className="w-5 h-5 text-[#7C3AED]" />
                        Upload Queue
                      </h4>
                      <button
                        onClick={() => {
                          if (uploadPaused) {
                            resumeUploads();
                            setUploadPaused(false);
                          } else {
                            pauseUploads();
                            setUploadPaused(true);
                          }
                        }}
                        className={`px-4 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-2 ${
                          uploadPaused
                            ? 'bg-green-600 hover:bg-green-700 text-white'
                            : 'bg-yellow-600 hover:bg-yellow-700 text-white'
                        }`}
                      >
                        {uploadPaused ? (
                          <>
                            <Play className="w-4 h-4" />
                            Resume
                          </>
                        ) : (
                          <>
                            <Pause className="w-4 h-4" />
                            Pause
                          </>
                        )}
                      </button>
                    </div>

                    {/* Progress Bar */}
                    <div className="mb-4">
                      <div className="flex items-center justify-between text-sm mb-2">
                        <span className="text-gray-400">
                          {Math.round((uploadStats.uploadedSize / 1024 / 1024) * 10) / 10} MB / {Math.round((uploadStats.totalSize / 1024 / 1024) * 10) / 10} MB
                        </span>
                        <span className="text-[#7C3AED] font-medium">
                          {Math.round((uploadStats.uploadedSize / uploadStats.totalSize) * 100)}%
                        </span>
                      </div>
                      <div className="w-full h-2 bg-[#0f1119] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-[#7C3AED] to-[#8B5CF6] transition-all duration-300"
                          style={{ width: `${(uploadStats.uploadedSize / uploadStats.totalSize) * 100}%` }}
                        />
                      </div>
                    </div>

                    {/* Stats Grid */}
                    <div className="grid grid-cols-4 gap-4">
                      <div className="bg-[#0f1119]/50 rounded-lg p-3 text-center border border-white/5">
                        <div className="text-2xl font-bold text-yellow-400">{uploadStats.queued}</div>
                        <div className="text-xs text-gray-400 mt-1">Queued</div>
                      </div>
                      <div className="bg-[#0f1119]/50 rounded-lg p-3 text-center border border-white/5">
                        <div className="text-2xl font-bold text-blue-400">{uploadStats.uploading}</div>
                        <div className="text-xs text-gray-400 mt-1">Uploading</div>
                      </div>
                      <div className="bg-[#0f1119]/50 rounded-lg p-3 text-center border border-white/5">
                        <div className="text-2xl font-bold text-green-400">{uploadStats.completed}</div>
                        <div className="text-xs text-gray-400 mt-1">Completed</div>
                      </div>
                      <div className="bg-[#0f1119]/50 rounded-lg p-3 text-center border border-white/5">
                        <div className="text-2xl font-bold text-red-400">{uploadStats.failed}</div>
                        <div className="text-xs text-gray-400 mt-1">Failed</div>
                      </div>
                    </div>

                    {/* Speed & ETA */}
                    <div className="mt-4 flex items-center justify-between text-sm">
                      <div className="flex items-center gap-2 text-gray-400">
                        <Wifi className="w-4 h-4" />
                        <span>Speed: <span className="text-white">{(uploadStats.uploadSpeed / 1024 / 1024).toFixed(2)} MB/s</span></span>
                      </div>
                      <div className="flex items-center gap-2 text-gray-400">
                        <Clock className="w-4 h-4" />
                        <span>ETA: <span className="text-white">{Math.ceil((uploadStats.totalSize - uploadStats.uploadedSize) / uploadStats.uploadSpeed / 60)} min</span></span>
                      </div>
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      onClick={retryFailedUploads}
                      disabled={uploadStats.failed === 0}
                      className="px-4 py-3 rounded-xl backdrop-blur-xl bg-white/5 border border-white/10 text-white hover:bg-white/10 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 font-medium"
                    >
                      <RotateCcw className="w-4 h-4" />
                      Retry Failed ({uploadStats.failed})
                    </button>
                    <button
                      onClick={clearCompletedUploads}
                      disabled={uploadStats.completed === 0}
                      className="px-4 py-3 rounded-xl backdrop-blur-xl bg-white/5 border border-white/10 text-white hover:bg-white/10 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 font-medium"
                    >
                      <CheckCircle className="w-4 h-4" />
                      Clear Completed ({uploadStats.completed})
                    </button>
                  </div>

                  {/* Recordings List */}
                  <div className="backdrop-blur-xl bg-white/5 border border-white/10 rounded-xl p-5">
                    <div className="flex items-center justify-between mb-4">
                      <h4 className="text-white font-medium">Recordings</h4>
                      {(uploadStats.uploading > 0 || uploadStats.queued > 0) && (
                        <Loader2 className="w-4 h-4 text-[#7C3AED] animate-spin" />
                      )}
                    </div>
                    <div className="space-y-3 max-h-96 overflow-y-auto">
                      {recordings.length === 0 && chunks.length === 0 ? (
                        <div className="text-center py-8 text-gray-500">
                          <Upload className="w-12 h-12 mx-auto mb-3 opacity-50" />
                          <p className="text-sm">No recordings yet</p>
                          <p className="text-xs mt-1">Start recording to see your recordings here</p>
                        </div>
                      ) : recordings.length > 0 ? (
                        recordings.map((recording) => {
                          const formatSize = (bytes: number) => {
                            const mb = bytes / 1024 / 1024;
                            return mb < 1 ? `${(bytes / 1024).toFixed(1)} KB` : `${mb.toFixed(1)} MB`;
                          };

                          const formatDuration = (ms: number) => {
                            const seconds = Math.floor(ms / 1000);
                            const minutes = Math.floor(seconds / 60);
                            const remainingSeconds = seconds % 60;
                            return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`;
                          };

                          const statusConfig: Record<string, {
                            bgClass: string;
                            textColor: string;
                            icon: any;
                          }> = {
                            recording: {
                              bgClass: 'bg-red-500/10 border border-red-500/20',
                              textColor: 'text-red-400',
                              icon: Disc,
                            },
                            paused: {
                              bgClass: 'bg-yellow-500/10 border border-yellow-500/20',
                              textColor: 'text-yellow-400',
                              icon: Pause,
                            },
                            stopped: {
                              bgClass: 'bg-[#0f1119]/50',
                              textColor: 'text-gray-400',
                              icon: CheckCircle,
                            },
                            uploading: {
                              bgClass: 'bg-blue-500/10 border border-blue-500/20',
                              textColor: 'text-blue-400',
                              icon: Upload,
                            },
                            uploaded: {
                              bgClass: 'bg-green-500/10 border border-green-500/20',
                              textColor: 'text-green-400',
                              icon: CheckCircle,
                            },
                            failed: {
                              bgClass: 'bg-red-500/10 border border-red-500/20',
                              textColor: 'text-red-400',
                              icon: AlertTriangle,
                            },
                          };

                          const config = statusConfig[recording.status] || statusConfig.stopped;
                          const StatusIcon = config.icon;

                          // CRITICAL: Only use Date.now() if ACTIVELY recording, otherwise use endTime or 0
                          const duration = recording.endTime
                            ? recording.endTime - recording.startTime - recording.pausedTime
                            : recording.status === 'recording'
                              ? Date.now() - recording.startTime - recording.pausedTime
                              : 0;

                          return (
                            <div key={recording.id} className={`rounded-lg p-4 backdrop-blur-xl ${config.bgClass}`}>
                              <div className="flex items-start justify-between mb-3">
                                <div className="flex-1">
                                  <div className="flex items-center gap-2 mb-1">
                                    <StatusIcon className={`w-4 h-4 ${config.textColor}`} />
                                    <span className="text-white font-medium">{recording.title}</span>
                                  </div>
                                  <div className="flex items-center gap-3 text-xs text-gray-400">
                                    <span className="flex items-center gap-1">
                                      <Clock className="w-3 h-3" />
                                      {formatDuration(duration)}
                                    </span>
                                    <span className="flex items-center gap-1">
                                      <HardDrive className="w-3 h-3" />
                                      {formatSize(recording.totalSize)}
                                    </span>
                                    <span>{recording.chunkIds.length} chunks</span>
                                  </div>
                                </div>
                                <span className={`text-xs ${config.textColor} capitalize px-2 py-1 rounded bg-white/5`}>
                                  {recording.status}
                                </span>
                              </div>

                              {(recording.status === 'uploading' || recording.uploadProgress > 0) && (
                                <>
                                  <div className="w-full h-1.5 bg-[#1a1d2e] rounded-full overflow-hidden mb-1">
                                    <div
                                      className="h-full bg-gradient-to-r from-[#7C3AED] to-[#8B5CF6] transition-all"
                                      style={{ width: `${recording.uploadProgress}%` }}
                                    />
                                  </div>
                                  <div className="flex items-center justify-between">
                                    <span className="text-xs text-gray-500">
                                      {recording.uploadProgress}% uploaded
                                    </span>
                                  </div>
                                </>
                              )}
                            </div>
                          );
                        })
                      ) : (
                        chunks.slice(0, 20).map((chunk) => {
                          const formatSize = (bytes: number) => {
                            const mb = bytes / 1024 / 1024;
                            return mb < 1 ? `${(bytes / 1024).toFixed(1)} KB` : `${mb.toFixed(1)} MB`;
                          };

                          const statusConfig: Record<string, {
                            bgClass: string;
                            textColor: string;
                            label: string;
                            showProgress: boolean;
                          }> = {
                            uploading: {
                              bgClass: 'bg-[#0f1119]/50',
                              textColor: 'text-blue-400',
                              label: 'Uploading...',
                              showProgress: true,
                            },
                            pending: {
                              bgClass: 'bg-[#0f1119]/50 opacity-60',
                              textColor: 'text-yellow-400',
                              label: 'Queued',
                              showProgress: false,
                            },
                            completed: {
                              bgClass: 'bg-green-500/10 border border-green-500/20',
                              textColor: 'text-green-400',
                              label: 'Completed',
                              showProgress: true,
                            },
                            failed: {
                              bgClass: 'bg-red-500/10 border border-red-500/20',
                              textColor: 'text-red-400',
                              label: 'Failed',
                              showProgress: false,
                            },
                          };

                          const config = statusConfig[chunk.status] || {
                            bgClass: 'bg-gray-500/10 border border-gray-500/20',
                            textColor: 'text-gray-400',
                            label: chunk.status || 'Unknown',
                            showProgress: false,
                          };

                          return (
                            <div key={chunk.id} className={`rounded-lg p-3 backdrop-blur-xl ${config.bgClass}`}>
                              <div className="flex items-center justify-between mb-2">
                                <span className="text-sm text-white font-medium truncate pr-2">
                                  {chunk.id.split('_').slice(-2).join('_')}.webm
                                </span>
                                <span className={`text-xs ${config.textColor} flex items-center gap-1 flex-shrink-0`}>
                                  {chunk.status === 'failed' && <AlertTriangle className="w-3 h-3" />}
                                  {chunk.status === 'completed' && <CheckCircle className="w-3 h-3" />}
                                  {config.label}
                                </span>
                              </div>

                              {config.showProgress && chunk.status !== 'completed' && (
                                <>
                                  <div className="w-full h-1.5 bg-[#1a1d2e] rounded-full overflow-hidden mb-1">
                                    <div
                                      className="h-full bg-[#7C3AED] transition-all"
                                      style={{ width: `${chunk.progress}%` }}
                                    />
                                  </div>
                                  <div className="flex items-center justify-between">
                                    <span className="text-xs text-gray-500">
                                      {formatSize(chunk.uploadedSize)} / {formatSize(chunk.size)}
                                    </span>
                                    <span className="text-xs text-gray-500">{chunk.progress}%</span>
                                  </div>
                                </>
                              )}

                              {chunk.status === 'pending' && (
                                <span className="text-xs text-gray-500">{formatSize(chunk.size)}</span>
                              )}

                              {chunk.status === 'completed' && (
                                <span className="text-xs text-green-500">{formatSize(chunk.size)}</span>
                              )}

                              {chunk.status === 'failed' && chunk.error && (
                                <span className="text-xs text-gray-500">{chunk.error}</span>
                              )}

                              {chunk.retryCount > 0 && (
                                <span className="text-xs text-orange-400 mt-1 block">
                                  Retry attempt: {chunk.retryCount}/3
                                </span>
                              )}
                            </div>
                          );
                        })
                      )}

                      {chunks.length > 20 && (
                        <div className="text-center py-2 text-xs text-gray-500">
                          Showing 20 of {chunks.length} chunks
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="relative backdrop-blur-xl bg-blue-500/10 border border-blue-500/20 rounded-xl p-5 overflow-hidden">
                    <div className="absolute inset-0 bg-gradient-to-br from-white/5 to-transparent pointer-events-none" />
                    <div className="relative flex items-start gap-3">
                      <Info className="w-5 h-5 text-blue-400 flex-shrink-0 mt-0.5" />
                      <div className="text-sm text-blue-300">
                        <p className="font-medium">Background uploads</p>
                        <p className="text-blue-400 mt-1">
                          Uploads continue in the background even if you minimize the browser. Completed chunks are automatically removed from local storage.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Coming Soon for other tabs */}
              {['general', 'design', 'live-stream', 'advanced'].includes(activeTab) && (
                <div className="flex flex-col items-center justify-center h-full text-center">
                  <div className="w-20 h-20 bg-[#7C3AED]/10 border border-[#7C3AED]/20 rounded-full flex items-center justify-center mb-4">
                    <Zap className="w-10 h-10 text-[#7C3AED]" />
                  </div>
                  <h3 className="text-xl font-bold text-white mb-2">Coming Soon</h3>
                  <p className="text-gray-400 max-w-md">
                    We're working on advanced {tabs.find(t => t.id === activeTab)?.label.toLowerCase()} settings. Stay tuned!
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
