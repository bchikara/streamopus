'use client';

import { logger } from '@/lib/logger';

import { useState, useEffect } from 'react';
import type { ComponentProps } from 'react';
import { X, Sliders, Palette, Radio, Disc, Zap, Upload, Settings2 } from 'lucide-react';
import { useRecording } from '@/contexts/RecordingContext';
import type { RecordingStreams } from '@/contexts/RecordingContext';
import { useResilientStudio as useStudio } from '@/contexts/ResilientStudioContext';
import { useToast } from '@/contexts/ToastContext';
import type { ChunkDetail, Recording } from '@/types/recording';

import { RecordingSettingsPanel } from './settings/RecordingSettingsPanel';
import { UploadQueuePanel } from './settings/UploadQueuePanel';
import { ComingSoonPanel } from './settings/ComingSoonPanel';

interface AllSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type TabType = 'recording' | 'upload-queue' | 'general' | 'design' | 'live-stream' | 'advanced';

type RecordingSettingsPanelProps = ComponentProps<typeof RecordingSettingsPanel>;

export default function AllSettingsModal({ isOpen, onClose }: AllSettingsModalProps) {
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
    getRecordingDuration,
    getTotalSize,
  } = useRecording();

  const { localStream, screenStream, audioStream, role } = useStudio();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<TabType>('recording');
  const [uploadPaused, setUploadPaused] = useState(false);
  const [chunks, setChunks] = useState<ChunkDetail[]>([]);
  const [recordings, setRecordings] = useState<Recording[]>([]);
  const [loadingChunks, setLoadingChunks] = useState(false);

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
            getAllUploadRecordings(),
          ]);
          setChunks(allChunks);
          // Filter out ghost recordings with 0 chunks (from old closure bug)
          const validRecordings = allRecordings.filter(rec => (rec.chunkIds?.length ?? rec.chunkCount) > 0);
          setRecordings(validRecordings);
        } catch (error) {
          logger.error('Failed to load upload data:', error);
        } finally {
          setLoadingChunks(false);
        }
      };
      loadData();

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

  // Utility formatters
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

  const handleStart = async () => {
    try {
      setIsStarting(true);
      const streams: RecordingStreams = {};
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
      logger.error('Failed to start recording:', error);
      showToast('error', error instanceof Error ? error.message : 'Couldn’t start recording. Try again.');
    } finally {
      setIsStarting(false);
    }
  };

  const handleStop = async () => {
    try {
      await stopRecording();
    } catch (error) {
      logger.error('Failed to stop recording:', error);
      showToast('error', 'Couldn’t stop the recording cleanly. Your footage is still saved locally.');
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
          className="w-full max-w-5xl h-[85vh] backdrop-blur-2xl bg-cue-overlay rounded-cue-xl shadow-cue-panel border border-white/[0.08] pointer-events-auto overflow-hidden flex"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Glassy overlay */}
          <div className="absolute inset-0 bg-gradient-to-br from-white/5 to-transparent pointer-events-none" />

          {/* Sidebar */}
          <div className="relative w-64 backdrop-blur-xl bg-cue-surface border-r border-white/[0.08] flex flex-col">
            {/* Header */}
            <div className="p-6 border-b border-white/[0.08]">
              <div className="flex items-center gap-3 mb-2">
                <div className="p-2 rounded-cue bg-cue-lime/15 border border-cue-lime/25">
                  <Settings2 className="w-5 h-5 text-cue-lime" />
                </div>
                <h2 className="text-2xl font-bold text-cue-text">Settings</h2>
              </div>
              <p className="text-sm text-cue-muted">Customize your studio</p>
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
                    className={`relative w-full flex items-center gap-3 px-4 py-3 rounded-cue-lg text-sm font-medium transition-all overflow-hidden ${
                      isActive
                        ? 'bg-cue-lime/15 text-cue-text border border-cue-lime/25 shadow-cue-card'
                        : 'text-cue-muted hover:bg-white/5 hover:text-cue-text'
                    }`}
                  >
                    {isActive && (
                      <div className="absolute inset-0 bg-gradient-to-r from-cue-lime/10 to-transparent animate-pulse" />
                    )}
                    <Icon className={`w-5 h-5 relative z-10 ${isActive ? 'text-cue-lime' : ''}`} />
                    <span className="relative z-10">{tab.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Footer */}
            <div className="p-4 border-t border-white/[0.08]">
              <div className="text-xs text-cue-faint">
                <p>Cue Studio v1.0</p>
                <p className="mt-1">Settings saved automatically</p>
              </div>
            </div>
          </div>

          {/* Content */}
          <div className="relative flex-1 flex flex-col">
            {/* Header */}
            <div className="flex items-center justify-between p-6 border-b border-white/[0.08] backdrop-blur-xl bg-cue-surface">
              <div>
                <h3 className="text-xl font-bold text-cue-text capitalize">
                  {tabs.find(t => t.id === activeTab)?.label}
                </h3>
                <p className="text-sm text-cue-muted mt-0.5">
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
                className="text-cue-muted hover:text-cue-text transition-colors p-2 hover:bg-white/10 rounded-cue"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Content Area */}
            <div className="flex-1 overflow-y-auto p-6">
              {activeTab === 'recording' && (
                <RecordingSettingsPanel
                  isRecording={isRecording}
                  recordingState={recordingState as RecordingSettingsPanelProps['recordingState']}
                  currentRecording={currentRecording}
                  recordingMode={recordingMode}
                  qualitySettings={qualitySettings as RecordingSettingsPanelProps['qualitySettings']}
                  updateQualitySettings={updateQualitySettings as RecordingSettingsPanelProps['updateQualitySettings']}
                  uploadTiming={uploadTiming}
                  setUploadTiming={setUploadTiming}
                  uploadStats={uploadStats}
                  duration={duration}
                  totalSize={totalSize}
                  isStarting={isStarting}
                  showQualityIndicator={showQualityIndicator}
                  setShowQualityIndicator={setShowQualityIndicator}
                  role={role}
                  onStart={handleStart}
                  onStop={handleStop}
                  formatDuration={formatDuration}
                  formatSize={formatSize}
                  formatSpeed={formatSpeed}
                />
              )}

              {activeTab === 'upload-queue' && (
                <UploadQueuePanel
                  uploadStats={uploadStats}
                  uploadPaused={uploadPaused}
                  setUploadPaused={setUploadPaused}
                  pauseUploads={pauseUploads}
                  resumeUploads={resumeUploads}
                  retryFailedUploads={retryFailedUploads}
                  clearCompletedUploads={clearCompletedUploads}
                  recordings={recordings}
                  chunks={chunks}
                  loadingChunks={loadingChunks}
                />
              )}

              {(['general', 'design', 'live-stream', 'advanced'] as readonly TabType[]).includes(activeTab) && (
                <ComingSoonPanel
                  tabLabel={tabs.find(t => t.id === activeTab)?.label ?? activeTab}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
