// Job payload types for all BullMQ/Bull queues

export interface ChunkUploadJob {
  recordingId: string;
  chunkId: string;
  sessionId: string;
  participantId: string;
  sourceId: string;
  chunkIndex: number;
  streamType: string;
}

export interface AudioExtractionJob {
  recordingId: string;
  videoFilePath: string;
  recordingName: string;
  trackId: string;
  userId?: string;
}

export interface AudioTranslationJob {
  recordingId: string;
  targetLanguage: string;
  voiceId: string;
  trackId: string;
}

export interface FinalizeRecordingJob {
  tempRecordingId: string;
  sessionId: string;
  projectId: string;
  participantId: string;
  duration: number;
  name: string;
  expectedChunkCount?: number;
}

export interface RecordingProcessingJob {
  recordingId: string;
  projectId: string;
}

export interface WaveformJob {
  recordingId: string;
  trackId: string;
  audioFilePath: string;
}

/** One person's own audio in a take, transcribed on its own and merged by time. */
export interface TranscriptionPart {
  audioPath: string;
  speaker: string;
}

/**
 * Where a transcription job's audio is: `s3Key` in storage (each attempt makes or reuses a local copy in
 * the job's own folder, services/transcriptionAudio.ts), or `audioPath`, a file on this server (a legacy
 * track stored on disk, and jobs queued before 2026-12-11, whose path was a download made at queue time).
 */
export interface TranscriptionSource {
  s3Key?: string;
  audioPath?: string;
}

export interface TranscriptionJob extends TranscriptionSource {
  recordingId: string;
  language?: string;
  userId?: string;
  /** Names the job's own folder for its audio copies; set with `s3Key` sources. */
  workId?: string;
  /** Each person's audio; when set, the job's own source is the first of them. */
  parts?: Array<TranscriptionSource & { speaker: string }>;
}

export interface ClipDetectionJob {
  recordingId: string;
  userId?: string;
}

/**
 * Assemble one studio take from its uploaded segments (S-1). `streams` is the
 * client's declaration of how many segments each stream produced; assembly
 * refuses to stitch across a missing one.
 */
export interface TakeAssemblyJob {
  recordingClientId: string;
  userId: string;
  projectId: string;
  sessionId?: string;
  name: string;
  streams: Partial<Record<'camera' | 'screen' | 'screen2' | 'screen3' | 'audio' | 'wav' | 'phone' | 'music', number>>;
  /** Segments the browser could never upload: assembled around, the hole filled and recorded (services/takeGaps.ts). */
  lost?: Partial<Record<'camera' | 'screen' | 'screen2' | 'screen3' | 'audio' | 'wav' | 'phone' | 'music', Array<{ index: number; startMs: number; durationMs: number }>>>;
  /** Client clock, ms since epoch. Informational: used for recordingStartedAt only. */
  startedAt?: number;
  /** The take was started in audio-only mode: no picture is kept, whatever the client uploaded. */
  audioOnly?: boolean;
  /** Where the take was paused, on its finished timeline (utils/takePauses.ts); stored on the Recording. */
  pauses?: Array<{ atSec: number; durationSec: number }>;
  /** `phone`: the person's phone camera (services/phoneCamera.ts), assembled as its own part `phone-<userId>` so the person's own part is never touched. */
  part?: 'phone';
}

export interface ClipRenderJob {
  clipId: string;
  userId?: string;
  /**
   * No longer read. The crop position is saved on the clip (`Clip.cropBias`)
   * and read when the job runs; kept so jobs queued before that still parse.
   */
  cropBias?: number;
}
