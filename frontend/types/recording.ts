// ─── Quality presets ─────────────────────────────────────────────────────────

export type RecordingQuality = '4k' | '1080p' | '720p' | '480p';

export type UploadPreference = 'during';

export interface QualityConfig {
  label: string;
  width: number;
  height: number;
  videoBitsPerSecond: number;
  audioBitsPerSecond: number;
  frameRate: number;
  description: string;
}

export const QUALITY_PRESETS: Record<RecordingQuality, QualityConfig> = {
  '4k': {
    label: '4K Ultra HD',
    width: 3840,
    height: 2160,
    videoBitsPerSecond: 20000000,
    audioBitsPerSecond: 320000,
    frameRate: 30,
    description: 'Best quality, largest file size (~2.5 GB/hour)',
  },
  '1080p': {
    label: '1080p Full HD',
    width: 1920,
    height: 1080,
    videoBitsPerSecond: 8000000,
    audioBitsPerSecond: 192000,
    frameRate: 30,
    description: 'High quality, balanced file size (~1 GB/hour)',
  },
  '720p': {
    label: '720p HD',
    width: 1280,
    height: 720,
    videoBitsPerSecond: 5000000,
    audioBitsPerSecond: 128000,
    frameRate: 30,
    description: 'Good quality, smaller file size (~600 MB/hour)',
  },
  '480p': {
    label: '480p SD',
    width: 854,
    height: 480,
    videoBitsPerSecond: 2500000,
    audioBitsPerSecond: 96000,
    frameRate: 30,
    description: 'Lower quality, smallest file size (~300 MB/hour)',
  },
};

export const UPLOAD_PREFERENCES = {
  during: {
    label: 'During Stream',
    description: 'Upload chunks while recording (real-time distributed recording)',
    icon: '📡',
  },
} as const;

export interface RecordingSettings {
  quality: RecordingQuality;
  uploadPreference: UploadPreference;
  streamQuality: '1080p' | '720p' | '480p';
}

export const DEFAULT_RECORDING_SETTINGS: RecordingSettings = {
  quality: '1080p',
  uploadPreference: 'during',
  streamQuality: '720p',
};

// ─── Recording session types ──────────────────────────────────────────────────

/** 'wav' is the mic recorded again as lossless WAV when that quality is chosen (lib/recording/PcmRecorder.ts). */
/** `phone`: a phone used as someone's extra camera in the studio (app/c/[token], backend services/phoneCamera.ts). */
export type StreamType = 'camera' | 'screen' | 'screen2' | 'screen3' | 'audio' | 'wav' | 'phone' | 'music';

export type RecordingStatus =
  | 'recording'
  | 'paused'
  | 'stopped'
  | 'uploading'
  | 'completed'
  | 'failed';

export interface RecordingChunk {
  id?: string;
  chunkIndex: number;
  blob?: Blob;
  timestamp: number;
  duration: number;
  size: number;
  mimeType: string;
  participantId: string;
  streamType: StreamType;
}

export interface Recording {
  id: string;
  title: string;
  sessionId: string;
  participantId: string;
  status: RecordingStatus;
  startTime: number;
  endTime?: number;
  pausedTime?: number;
  duration: number;
  totalSize: number;
  chunkCount: number;
  uploadedChunks: number;
  quality: string;
  streamType: StreamType;
  chunkIds?: string[];
  uploadProgress?: number;
}

export interface RecordingQualitySettings {
  videoQuality: string;
  /** Frames a second the camera opens and records at (60 only where the camera and plan allow it). Missing means 30. */
  frameRate?: 30 | 60;
  streamingQuality: string;
  audioQuality: string;
  noiseReduction: boolean;
  autoVolume: boolean;
}

export interface RecordingSession {
  id: string;
  sessionId: string;
  startTime: number;
  endTime?: number;
  recordingIds: string[];
}

export type RecordingMode = 'local' | 'distributed' | 'audio-video' | 'audio-only';

// ─── Upload types ─────────────────────────────────────────────────────────────

export interface UploadStats {
  queued: number;
  uploading: number;
  completed: number;
  failed: number;
  /**
   * Tracks that uploaded successfully but hold an INCOMPLETE recording, because
   * the media stream died mid-take. Not the same as `failed` (nothing landed) —
   * these need their own message, since "saved" would be a lie.
   * See docs/STUDIO_FUNCTIONAL_GAPS.md S-1.
   */
  truncated?: number;
  uploadSpeed: number;
  uploadedSize: number;
  totalSize: number;
  paused?: boolean;
}

export type ChunkUploadStatus = 'pending' | 'uploading' | 'completed' | 'failed';

export interface ChunkDetail {
  id: string;
  status: ChunkUploadStatus;
  uploadStatus?: ChunkUploadStatus;
  progress: number;
  uploadProgress?: number;
  size: number;
  uploadedSize: number;
  error?: string;
  uploadError?: string;
  retryCount: number;
  recordingId?: string;
  participantId?: string;
  chunkIndex?: number;
  sessionId?: string;
}
