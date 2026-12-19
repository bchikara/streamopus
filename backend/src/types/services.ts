import type { Readable } from 'stream';

// ─── Transcription ────────────────────────────────────────────────────────────

export interface TranscriptWord {
  start: number;
  end: number;
  text: string;
  confidence?: number;
  /** Who said it, when a take is transcribed person by person. */
  speaker?: string;
}

export interface Transcript {
  language: string;
  words: TranscriptWord[];
  fullText: string;
  duration: number;
  /** Where the speaker labels came from (Transcript.speakerSource). */
  speakerSource?: 'tracks' | 'model' | 'none';
}

// ─── Media / FFmpeg ───────────────────────────────────────────────────────────

export interface MediaMetadata {
  duration: number;
  codec: string;
  bitrate: number;
  format: string;
  size: number;
  resolution?: string;
  width?: number;
  height?: number;
  fps?: number;
  aspectRatio?: string;
  sampleRate?: number;
  channels?: number;
  audioCodec?: string;
}

// ─── Storage ──────────────────────────────────────────────────────────────────

export interface FileInfo {
  size: number;
  mimeType: string;
  exists: boolean;
}

export interface ReadChunkResult {
  buffer: Buffer;
  bytesRead: number;
}

// ─── Streaming ────────────────────────────────────────────────────────────────

export interface RangeHeader {
  start: number;
  end: number;
}

export interface StreamOptions {
  userId: string;
  trackId: string;
  range?: string;
}

export interface RecordingVideoStreamOptions {
  userId: string;
  recordingId: string;
  range?: string;
}

// ─── R2 / Object Storage uploads ─────────────────────────────────────────────

export interface DirectUploadParams {
  fileName: string;
  fileType: 'video' | 'audio' | 'image';
  mimeType: string;
  stream: Readable;
  fileSize: number;
  customKey?: string;
}

export interface InitiateUploadParams {
  userId: string;
  projectId: string;
  /** Studio session this upload belongs to (only set for recording uploads). */
  sessionId?: string;
  /** Client-generated recordingId; groups uploads from the same recording session across participants. */
  recordingClientId?: string;
  /**
   * Set only for studio take segments. A take is recorded as one or more
   * segments per stream (a new segment starts whenever a track dies and comes
   * back), and the server stitches them once the client declares the take
   * complete. File uploads leave these unset and keep the one-file-one-Recording
   * path. See docs/STUDIO_FUNCTIONAL_GAPS.md S-1.
   */
  streamType?: TakeStreamType;
  segmentIndex?: number;
  /** Where this segment starts, in ms from the start of the take. */
  segmentStartMs?: number;
  /** A file of several imported together: "<recordingId>:<slot>" (services/multitrack/). */
  multitrack?: string;
  fileName: string;
  fileSize: number;
  fileType: 'video' | 'audio' | 'image';
  mimeType: string;
  totalParts: number;
  /** Library files only: what the browser matches a re-picked file against to resume ("lm:<ms>;h:<sha256 of first+last MB>"). */
  fingerprint?: string;
  /** Library files only: bytes per part, so a resumed upload cuts the file the same way. */
  partSize?: number;
}

/** 'wav' = a person's mic again as lossless WAV (frontend lib/recording/PcmRecorder). */
export type TakeStreamType = 'camera' | 'screen' | 'screen2' | 'screen3' | 'audio' | 'wav' | 'phone' | 'music';

export interface UploadResult {
  success: boolean;
  message: string;
  file?: {
    filename: string;
    originalName: string;
    path: string;
    size: number;
    type: 'image' | 'audio' | 'video';
    mimeType: string;
  };
}

// ─── Voice / TTS ──────────────────────────────────────────────────────────────

export type VoiceGender = 'male' | 'female' | 'neutral';

export interface VoiceOption {
  id: string;
  name: string;
  gender: VoiceGender;
  provider: 'free';
  voiceId: string;
  description: string;
  previewUrl?: string;
}

export interface FreeVoiceOption {
  id: string;
  name: string;
  gender: VoiceGender;
  language: string;
  description: string;
  quality: string;
  supportsCloning: boolean;
}

export interface GenerateVoiceInput {
  text: string;
  voiceId: string;
  projectId: string;
  speed?: number;
  format?: 'mp3' | 'opus' | 'aac' | 'flac';
  /** Who asked: the file is named for them so only they can play it back (utils/uploadsAccess.ts). */
  ownerId?: string;
  /** Language of the text (ISO 639-1); hosted voices pick their accent from it. */
  language?: string;
}

export interface GenerateVoiceResult {
  success: boolean;
  message: string;
  audioUrl?: string;
  duration?: number;
  voiceName?: string;
  fileSize?: number;
}

export type GenerateFreeVoiceInput = Omit<GenerateVoiceInput, 'format'>;
export type GenerateFreeVoiceResult = GenerateVoiceResult;

// ─── Link Preview ─────────────────────────────────────────────────────────────

export interface LinkPreviewData {
  url: string;
  title?: string;
  description?: string;
  image?: string;
  siteName?: string;
  favicon?: string;
}
