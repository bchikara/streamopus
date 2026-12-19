import type { Transcript } from '../../types/services';

/**
 * One interface per AI feature (speech to text, translation, text to speech,
 * audio enhance, AI avatar video),
 * so the server can swap a local service for a hosted API by setting an env
 * var. Every adapter talks plain REST with fetch (no SDKs); the fetch it uses
 * is injected so the checks can stand in for the network.
 */

export type ProviderKind = 'transcribe' | 'translate' | 'tts' | 'enhance' | 'avatar';

export const TRANSCRIBE_IDS = ['local', 'deepgram', 'assemblyai', 'openai'] as const;
export const TRANSLATE_IDS = ['deepl', 'google-cloud', 'local-dev'] as const;
export const TTS_IDS = ['elevenlabs', 'azure', 'google', 'local-dev'] as const;
export const ENHANCE_IDS = ['local', 'auphonic'] as const;
/** AI avatar video. `none` (default) keeps the feature off; there is no local or fake avatar provider. */
export const AVATAR_IDS = ['none', 'tavus'] as const;

export type TranscribeId = (typeof TRANSCRIBE_IDS)[number];
export type TranslateId = (typeof TRANSLATE_IDS)[number];
export type TtsId = (typeof TTS_IDS)[number];
export type EnhanceId = (typeof ENHANCE_IDS)[number];
export type AvatarId = Exclude<(typeof AVATAR_IDS)[number], 'none'>;

/** Why a feature shows the calm "not set up" state instead of working. */
export type NotReadyReason = 'no-key' | 'licence' | 'unknown-provider' | 'unreachable';

/** What the health line and Settings show. Never carries a key. */
export interface ProviderInfo {
  kind: ProviderKind;
  id: string;
  label: string;
  hosted: boolean;
  ready: boolean;
  reason?: NotReadyReason;
  /** Short extra fact, such as the local model size. */
  note?: string;
}

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
export type Sleeper = (ms: number) => Promise<void>;

export interface TranscribeInput {
  /** Absolute path of the audio (or video) file on this server. */
  file: string;
  /** ISO 639-1 code; absent means detect it. */
  language?: string;
  /** Lets the local service send progress for a single whole-file request. */
  recordingId?: string;
  /** Overrides the time limit of one request. */
  timeoutMs?: number;
}

export interface Transcriber {
  id: TranscribeId;
  label: string;
  /**
   * 'pieces': long files are cut into ~5 minute WAV pieces first (the local
   * Whisper service, and OpenAI with its 25 MB upload limit). 'whole': the
   * file goes in one request, so speaker labels stay the same for the whole take.
   */
  mode: 'pieces' | 'whole';
  /** Upload limit of one request, when the provider has one. */
  maxUploadBytes?: number;
  transcribe(input: TranscribeInput): Promise<Transcript>;
}

export interface Translator {
  id: TranslateId;
  label: string;
  translate(text: string, target: string, source?: string): Promise<string>;
}

export type VoiceGender = 'male' | 'female' | 'neutral';

export interface TtsRequest {
  text: string;
  /** Cue's own voice id (jenny, james...), as the local service knows them. */
  voiceId: string;
  gender: VoiceGender;
  speed: number;
  /** Target language (ISO 639-1) when known; hosted voices pick an accent from it. */
  language?: string;
}

/** Hosted voices answer with the audio itself; the local service with a link to download. */
export type TtsResult =
  | { kind: 'bytes'; audio: Buffer; ext: '.mp3' | '.wav' }
  | { kind: 'url'; url: string; ext: string; duration?: number; fileSize?: number };

export interface TtsProvider {
  id: TtsId;
  label: string;
  synthesize(req: TtsRequest): Promise<TtsResult>;
}

export interface EnhanceFileRequest {
  /** Absolute path of the take's sound, all voices mixed as recorded (WAV). */
  file: string;
  /** Integrated loudness to finish at (LUFS) and the true-peak ceiling (dBTP). */
  targetLufs: number;
  truePeakDb: number;
  /** Where the enhanced file is written (FLAC). */
  outPath: string;
  signal: AbortSignal;
  onProgress?: (fraction: number) => void;
}

/**
 * Audio enhance (services/audioEnhance/). `local` is the in-process ffmpeg
 * chain, which works per voice (so speakers can be levelled against each
 * other) and is run by the audio enhance service itself; a hosted provider
 * gets the mixed take as one file and sends back the enhanced file.
 */
export type Enhancer =
  | { id: 'local'; label: string; hosted: false }
  | { id: Exclude<EnhanceId, 'local'>; label: string; hosted: true; enhanceFile(req: EnhanceFileRequest): Promise<void> };

/** A ready-made presenter the provider offers to everyone (never a real person's likeness made by a Cue user). */
export interface StockAvatar { id: string; name: string; previewImageUrl?: string; previewVideoUrl?: string }

/** Where a provider job stands. Failed carries the provider's reason in plain words. */
export type AvatarJobState =
  | { state: 'pending'; progress?: number }
  | { state: 'ready'; downloadUrl?: string }
  | { state: 'failed'; message: string };

export interface AvatarTrainRequest {
  name: string;
  /** A signed link to the person's clip; the provider downloads it. */
  trainingVideoUrl: string;
}

export interface AvatarRenderRequest {
  /** The provider's avatar id (the person's own, or a stock one). */
  avatarId: string;
  name: string;
  /** Spoken by the provider's own voice (`voiceId`), or... */
  script?: string;
  voiceId?: string;
  /** ...a signed link to Cue's AI voice audio, which the avatar lip-syncs to. */
  audioUrl?: string;
}

/**
 * AI avatar video (services/aiAvatar/). Async only: train an avatar from a
 * clip, render a video of it speaking, poll, download, then delete the
 * provider's copy. Deleting an id that is already gone counts as done.
 * The real-time streaming avatar is not here (docs/AI_AVATARS.md, "Later").
 */
export interface AvatarProvider {
  id: AvatarId;
  label: string;
  /** The provider has voices of its own (else only Cue's AI voice audio can be used). */
  ownVoices: boolean;
  stockAvatars(): Promise<StockAvatar[]>;
  trainAvatar(req: AvatarTrainRequest): Promise<{ providerAvatarId: string }>;
  avatarStatus(providerAvatarId: string): Promise<AvatarJobState>;
  deleteAvatar(providerAvatarId: string): Promise<void>;
  renderVideo(req: AvatarRenderRequest): Promise<{ providerVideoId: string }>;
  videoStatus(providerVideoId: string): Promise<AvatarJobState>;
  /** Writes the finished video to `outPath` (https links only). */
  downloadVideo(downloadUrl: string, outPath: string): Promise<void>;
  deleteVideo(providerVideoId: string): Promise<void>;
}

/** A hosted API answered with an error (or something we cannot read). The message never contains a key. */
export class ProviderError extends Error {
  constructor(readonly provider: string, readonly status: number | undefined, message: string) {
    super(`${provider}: ${message}`);
    this.name = 'ProviderError';
  }
}

/** The feature has no usable provider on this server: screens show "not set up", never a red error. */
export class NotSetUpError extends Error {
  constructor(readonly kind: ProviderKind, readonly reason: NotReadyReason) {
    super(`${kind} is not set up on this server`);
    this.name = 'NotSetUpError';
  }
}
