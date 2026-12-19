// Socket event payload types for SocketContext

export interface AudioTrackPayload {
  id: string;
  name: string;
  type: string;
  url: string;
  duration: number;
  status: string;
}

export interface AudioExtractionCompleteEvent {
  recordingId: string;
  trackId: string;
  track: AudioTrackPayload;
}

export interface AudioExtractionErrorEvent {
  recordingId: string;
  trackId: string;
  error: string;
}

export interface AudioExtractionProgressEvent {
  recordingId: string;
  trackId: string;
  progress: number;
  status: string;
}

export interface TranscriptWord {
  start: number;
  end: number;
  text: string;
  confidence?: number;
}

export interface TranscriptPayload {
  language: string;
  words: TranscriptWord[];
  fullText: string;
  duration: number;
  generatedAt: string;
}

export interface TranscriptCompleteEvent {
  recordingId: string;
  transcript: TranscriptPayload;
}

export interface ProjectRenamedEvent {
  projectId: string;
  name: string;
  source?: string;
}

export interface TranscriptErrorEvent {
  recordingId: string;
  error: string;
}

export interface TranscriptProgressEvent {
  recordingId: string;
  progress: number;
  status: string;
}

export interface TranslationTrackPayload extends AudioTrackPayload {
  hidden: boolean;
}

export interface TranslationCompleteEvent {
  recordingId: string;
  trackId: string;
  track: TranslationTrackPayload;
}

export interface TranslationErrorEvent {
  recordingId: string;
  trackId: string;
  error: string;
}

export interface TranslationProgressEvent {
  recordingId: string;
  trackId: string;
  progress: number;
  status: string;
}

export interface QueuePositionUpdateEvent {
  recordingId: string;
  trackId?: string;
  position: number;
  queueType: 'transcription' | 'translation';
  status: string;
}

export interface TranscriptionCancelledEvent {
  recordingId: string;
  message: string;
  wasProcessing: boolean;
}

export interface TranslationCancelledEvent {
  recordingId: string;
  trackId?: string;
  message: string;
  wasProcessing: boolean;
}
