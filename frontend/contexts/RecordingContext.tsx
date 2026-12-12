'use client';

import React, { createContext, useContext, useState, useCallback, useEffect, useRef, ReactNode } from 'react';
import { RecordingState } from '@/lib/recording/RecordingStateMachine';
import { recordingOrchestrator } from '@/lib/recording/RecordingOrchestrator';
import { writeActiveRecordingMarker, clearActiveRecordingMarker, holdRecordingLock } from '@/lib/recording/activeRecordingMarker';
import { RecordingSafetyOverlays } from '@/components/studio/RecordingSafetyOverlays';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useSession } from '@/contexts/SessionContext';
import { logger } from '@/lib/logger';
import type {
  Recording,
  RecordingQualitySettings,
  RecordingSession,
  RecordingMode,
  UploadStats,
  ChunkDetail,
  StreamType,
} from '@/types/recording';

export type {
  RecordingChunk,
  Recording,
  RecordingQualitySettings,
  RecordingSession,
  RecordingMode,
  UploadStats,
  ChunkDetail,
} from '@/types/recording';

export type RecordingStreams = Partial<Record<StreamType, MediaStream>>;

interface RecordingContextValue {
  isRecording: boolean;
  recordingState: RecordingState;
  currentSession: RecordingSession | null;
  currentRecording: Recording | null;
  lastCompletedRecording: Recording | null;
  qualitySettings: RecordingQualitySettings;
  uploadTiming: 'during' | 'after';
  uploadStats: UploadStats;
  recordingMode: RecordingMode;
  recordingTitle: string;

  /** Starts this browser's recorder for a take the server made (lib/recording/requestTake.ts): its id and start. */
  startRecording: (streams: RecordingStreams, take: { recordingId: string; takeOrigin?: number }) => Promise<{ recordingId: string }>;
  stopRecording: () => Promise<void>;
  startSession: (sessionId: string) => void;

  updateQualitySettings: (settings: Partial<RecordingQualitySettings>) => void;
  setUploadTiming: (timing: 'during' | 'after') => void;
  setRecordingMode: (mode: RecordingMode) => void;
  setRecordingTitle: (title: string) => void;

  pauseUploads: () => void;
  resumeUploads: () => void;
  retryFailedUploads: () => void;
  clearCompletedUploads: () => void;

  getRecordingDuration: () => number;
  getTotalSize: () => number;

  getAllUploadChunks: () => Promise<ChunkDetail[]>;
  getAllUploadRecordings: () => Promise<Recording[]>;

  addSourceToRecording: (stream: MediaStream, sourceId: string, sourceName: string) => void;
}

const defaultUploadStats: UploadStats = {
  queued: 0,
  uploading: 0,
  completed: 0,
  failed: 0,
  uploadSpeed: 0,
  uploadedSize: 0,
  totalSize: 0,
};

const QUALITY_KEY = 'cue:recording-quality';

const defaultQuality: RecordingQualitySettings = {
  videoQuality: '1080p',
  streamingQuality: '720p',
  audioQuality: 'high',
  noiseReduction: true,
  autoVolume: true,
};

const RecordingContext = createContext<RecordingContextValue | null>(null);

export function useRecording(): RecordingContextValue {
  const ctx = useContext(RecordingContext);
  if (!ctx) throw new Error('useRecording must be used within RecordingProvider');
  return ctx;
}

interface RecordingProviderProps {
  children: ReactNode;
}

export function RecordingProvider({ children }: RecordingProviderProps) {
  const { user } = useUserProfile();
  const { projectIdForSession } = useSession();

  const [isRecording, setIsRecording] = useState(false);
  const [recordingState, setRecordingState] = useState<RecordingState>(RecordingState.IDLE);
  const [currentSession, setCurrentSession] = useState<RecordingSession | null>(null);
  const [currentRecording, setCurrentRecording] = useState<Recording | null>(null);
  const [lastCompletedRecording, setLastCompletedRecording] = useState<Recording | null>(null);
  const [qualitySettings, setQualitySettings] = useState<RecordingQualitySettings>(defaultQuality);
  // The chosen quality is remembered on this computer (it sets the camera's capture size).
  useEffect(() => {
    try {
      const saved = localStorage.getItem(QUALITY_KEY);
      if (saved) setQualitySettings((prev) => ({ ...prev, ...(JSON.parse(saved) as Partial<RecordingQualitySettings>) }));
    } catch { /* default quality */ }
  }, []);
  const [uploadStats, setUploadStats] = useState<UploadStats>(defaultUploadStats);
  const [recordingMode, setRecordingMode] = useState<RecordingMode>('audio-video');
  const [recordingTitle, setRecordingTitle] = useState('');

  const startTimeRef = useRef<number>(0);
  const releaseLockRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const unsubStats = recordingOrchestrator.onStatsChange(setUploadStats);
    const unsubComplete = recordingOrchestrator.onComplete((recordingId) => {
      logger.info('[RecordingContext] all uploads complete', { recordingId });
    });
    return () => {
      unsubStats();
      unsubComplete();
    };
  }, []);

  useEffect(() => {
    const uploadsInFlight = uploadStats.uploading > 0;
    if (!isRecording && !uploadsInFlight) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isRecording, uploadStats.uploading]);

  const startSession = useCallback((sessionId: string) => {
    setCurrentSession({
      id: `session-${Date.now()}`,
      sessionId,
      startTime: Date.now(),
      recordingIds: [],
    });
  }, []);

  const startRecording = useCallback(async (streams: RecordingStreams, take: { recordingId: string; takeOrigin?: number }) => {
    const participantId = user?.id || (user as unknown as { _id?: string })?._id;
    if (!participantId) {
      throw new Error('Cannot start recording: user not loaded');
    }
    if (!projectIdForSession) {
      throw new Error('Cannot start recording: no project linked to this session');
    }
    if (!currentSession?.sessionId) {
      throw new Error('Cannot start recording: session not initialised');
    }

    // The server's id, never one made here (security review round 8).
    const { recordingId } = take;
    startTimeRef.current = Date.now();

    const rec: Recording = {
      id: recordingId,
      title: recordingTitle || 'Recording',
      sessionId: currentSession.sessionId,
      participantId,
      status: 'recording',
      startTime: Date.now(),
      duration: 0,
      totalSize: 0,
      chunkCount: 0,
      uploadedChunks: 0,
      quality: qualitySettings.videoQuality,
      streamType: 'camera',
    };
    setCurrentRecording(rec);

    await recordingOrchestrator.start({
      recordingId,
      sessionId: currentSession.sessionId,
      projectId: projectIdForSession,
      participantId,
      streams,
      qualitySettings,
      title: recordingTitle || undefined,
      ...(take.takeOrigin !== undefined ? { takeOrigin: take.takeOrigin } : {}),
    });

    // Persist the crash marker: if this page dies before a clean stop, the
    // next load finds it and surfaces the interrupted-recording banner.
    writeActiveRecordingMarker({
      recordingId,
      sessionId: currentSession.sessionId,
      projectId: projectIdForSession,
      participantId,
      startTime: startTimeRef.current,
      title: recordingTitle || undefined,
    });
    // Tells other tabs this take is live, not interrupted (released after the uploads settle).
    releaseLockRef.current?.();
    releaseLockRef.current = holdRecordingLock();

    setIsRecording(true);
    setRecordingState(RecordingState.RECORDING);
    return { recordingId };
  }, [user, projectIdForSession, currentSession, qualitySettings, recordingTitle]);

  const stopRecording = useCallback(async () => {
    await recordingOrchestrator.stop();
    setIsRecording(false);
    setRecordingState(RecordingState.STOPPING);
    // Don't tear down until every blob has reached R2 — closing the tab earlier
    // orphans R2 multipart parts and loses the recording.
    const failedUploads = await recordingOrchestrator.waitForUploads();
    // Only clear the crash marker when every blob actually LANDED. waitForUploads
    // resolves on settled (uploaded or failed), so clearing unconditionally — the
    // previous behaviour — wiped the one durable record that footage never
    // reached R2, on exactly the runs where that record matters most.
    // A truncated take is also not a clean save — footage never made it into any
    // blob — so the marker stays for that too.
    const truncatedTracks = recordingOrchestrator.getStats().truncated ?? 0;
    releaseLockRef.current?.();
    releaseLockRef.current = null;
    if (failedUploads === 0 && truncatedTracks === 0) {
      clearActiveRecordingMarker();
    } else {
      logger.error('[RecordingContext] recording incomplete; keeping crash marker', {
        failedUploads, truncatedTracks,
      });
    }
    setRecordingState(RecordingState.STOPPED);
    if (currentRecording) {
      const completed = { ...currentRecording, status: 'stopped' as const, endTime: Date.now() };
      setLastCompletedRecording(completed);
      setCurrentRecording(null);
    }
  }, [currentRecording]);

  /*
   * pauseRecording / resumeRecording were removed deliberately (2026-07-28).
   *
   * They only called setRecordingState — flipping the label to PAUSED while the
   * MediaRecorder kept rolling. Nothing consumed them, so it was never
   * user-visible, but it was a loaded gun: the next person to add a pause button
   * would have shipped a UI that says PAUSED while still recording.
   *
   * `LocalRecorder.pause()/resume()` are real and the state machine declares the
   * transitions. Wiring them properly needs the multi-segment recording model
   * (LAUNCH_READINESS 4.2 / docs/STUDIO_FUNCTIONAL_GAPS.md S-1) so the paused
   * gap can be represented in the output, plus a `pause-recording` socket event
   * so a pause propagates to guests. Until then, absent beats lying.
   */

  const updateQualitySettings = useCallback((settings: Partial<RecordingQualitySettings>) => {
    setQualitySettings(prev => {
      const next = { ...prev, ...settings };
      try { localStorage.setItem(QUALITY_KEY, JSON.stringify({ videoQuality: next.videoQuality, audioQuality: next.audioQuality, frameRate: next.frameRate })); } catch { /* not remembered */ }
      return next;
    });
  }, []);

  const setUploadTiming = useCallback((_timing: 'during' | 'after') => {}, []);

  const pauseUploads = useCallback(() => {}, []);
  const resumeUploads = useCallback(() => {}, []);
  const retryFailedUploads = useCallback(() => {}, []);
  const clearCompletedUploads = useCallback(() => {}, []);

  const getRecordingDuration = useCallback(() => {
    if (!startTimeRef.current) return 0;
    return Math.floor((Date.now() - startTimeRef.current) / 1000);
  }, []);

  const getTotalSize = useCallback(() => uploadStats.totalSize, [uploadStats]);

  const getAllUploadChunks = useCallback(async (): Promise<ChunkDetail[]> => {
    const entries = recordingOrchestrator.getActiveStreams();
    return entries.map((e, i) => ({
      id: `${e.recordingId}-${e.streamType}`,
      status: e.status === 'recording' ? 'pending' : e.status === 'uploading' ? 'uploading' : e.status === 'completed' ? 'completed' : 'failed',
      uploadStatus: e.status === 'recording' ? 'pending' : e.status === 'uploading' ? 'uploading' : e.status === 'completed' ? 'completed' : 'failed',
      progress: e.percent,
      uploadProgress: e.percent,
      size: e.totalBytes,
      uploadedSize: e.uploadedBytes,
      error: e.error,
      uploadError: e.error,
      retryCount: 0,
      recordingId: e.recordingId,
      participantId: e.participantId,
      chunkIndex: i,
      sessionId: currentSession?.sessionId,
    }));
  }, [currentSession]);

  const getAllUploadRecordings = useCallback(async (): Promise<Recording[]> => {
    return currentRecording ? [currentRecording] : [];
  }, [currentRecording]);

  const addSourceToRecording = useCallback(
    (_stream: MediaStream, _sourceId: string, _sourceName: string) => {},
    []
  );

  const value: RecordingContextValue = {
    isRecording,
    recordingState,
    currentSession,
    currentRecording,
    lastCompletedRecording,
    qualitySettings,
    uploadTiming: 'during' as const,
    uploadStats,
    recordingMode,
    recordingTitle,
    startRecording,
    stopRecording,
    startSession,
    updateQualitySettings,
    setUploadTiming,
    setRecordingMode,
    setRecordingTitle,
    pauseUploads,
    resumeUploads,
    retryFailedUploads,
    clearCompletedUploads,
    getRecordingDuration,
    getTotalSize,
    getAllUploadChunks,
    getAllUploadRecordings,
    addSourceToRecording,
  };

  return (
    <RecordingContext.Provider value={value}>
      {children}
      {/* App-wide safety UI: interrupted-recording banner + upload assurance
          pill. Lives here so it follows the user across routes while the
          singleton orchestrator finishes uploads. */}
      <RecordingSafetyOverlays />
    </RecordingContext.Provider>
  );
}
