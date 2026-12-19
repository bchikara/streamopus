import mongoose, { Document, Schema } from 'mongoose';
import { ASPECT_ORDER, PLATFORMS, type Target } from '../utils/platformFormats';
import { CLIP_CAPTION_PRESETS } from '../utils/clipCaptions';
import { AV_KINDS, type AvKind } from '../utils/avEvents';
import type { StoredSample } from './FootageJob';
import { AUDIOGRAM_ASPECTS, AUDIOGRAM_WAVES, type AudiogramStyle } from '../utils/audiogram';
import type { ClipExtras } from '../utils/clipExtras';

/**
 * A candidate short-form cut detected inside a Recording.
 *
 * Clips are PROPOSALS, not artifacts. Detection scores transcript windows and
 * writes rows with `status:'suggested'` and no media; rendering to a real file
 * happens later, only for clips a human keeps. That ordering is deliberate —
 * cutting video is the expensive step, and most suggestions are discarded.
 *
 * Boundaries come from word-level transcript timestamps, so a clip starts and
 * ends on an actual word rather than an arbitrary second.
 */

export type ClipStatus =
  | 'suggested'   // detector proposed it; no media rendered
  | 'rendering'   // ffmpeg cut in flight
  | 'ready'       // media exists at s3Key
  | 'error'       // render failed; see error
  | 'discarded';  // human rejected it

/** Why the detector thought this window was worth cutting. */
export interface IClipSignals {
  /** Words per minute over the window vs. the recording's median. >1 = faster. */
  paceRatio: number;
  /** Count of hook/opinion phrases ("the thing is", "here's why", "nobody talks about"). */
  hookCount: number;
  /** Count of question marks — questions tend to open shareable answers. */
  questionCount: number;
  /** Mean word-level ASR confidence. Low = likely garbled, penalise it. */
  meanConfidence: number;
  /** Window length in seconds. */
  durationSec: number;
  /** Points added because the host marked a moment in or beside this window. Absent when none. */
  markBoost?: number;
  /** Points added by sound and picture moments (laughter, loud moment, movement; capped at 30). Absent when none. */
  avBoost?: number;
  /** Those points per kind of moment, before the cap (utils/clipAvScore). */
  av?: Partial<Record<AvKind, number>>;
  /** How strongly the first 3 seconds open (0-1): a hook phrase, a question, a number, a direct "you". Absent on older rows. */
  hookOpen?: number;
  /** Concrete specifics said in the window: numbers, names, strong words. Absent on older rows. */
  keywordCount?: number;
  /** Times the speaker changes inside the window. Absent when the words carry no speakers. */
  speakerTurns?: number;
  /** People speaking in the window. Absent when the words carry no speakers. */
  speakers?: number;
}

/** One made file of a clip, in one shape, and what it was cut with. */
export interface IClipRender {
  aspect: string;
  s3Key: string;
  url: string;
  size: number;
  width: number;
  height: number;
  startSec: number;
  endSec: number;
  cropBias: number;
  rendererVersion: string;
  /** Cut with Follow the speaker wanted; absent on files made before it existed. */
  follow?: boolean;
  /** Where the crop went, [SOURCE seconds, crop position] (utils/clipFollow); empty or absent: the fixed crop. */
  followKeys?: number[][];
  /** Caption style burned in ('off' or a utils/clipCaptions preset); absent on files made before captions: off. */
  captions?: string;
  /** An audiogram's look when it was made (utils/audiogram audiogramLook); absent on video clips. */
  look?: string;
  /** What the extras made (utils/clipExtras extrasKey); absent: none. */
  extras?: string;
  /** Cut with Auto-frame faces wanted; absent: off. */
  autoFrame?: boolean;
  /** Where the face-tracked crop went, [CLIP seconds, crop x, crop y] (utils/autoFrame); absent: not auto-framed. */
  frameKeys?: number[][];
  /** 'split': two speakers stacked, each from their own camera file (services/clipSplitRender.ts); absent: one picture. */
  layout?: 'split';
  /** Carries the trial's "Made with Cue" label (utils/clipBadge.ts); absent: no label. */
  badge?: boolean;
}

/** Face samples of a stretch of the clip's source, for Auto-frame faces (services/clipAutoFrame/plan.ts). */
export interface IAutoFrameCache {
  version: string;
  sourceKey: string;
  /** 'stored-faces', 'faces' (YuNet) or 'skin' (the Node fallback). */
  engine: string;
  startSec: number;
  endSec: number;
  samples: StoredSample[];
}

/**
 * The AI pass's read of a candidate (services/momentScore): label, score,
 * reason and hook. `key` says which words and prompt it was made from; a
 * different key means the transcript or the cut changed and it is not shown.
 */
export interface IClipMoment {
  label: string;
  score: number;
  reason: string;
  hook: string;
  key: string;
  model: string;
  scoredAt: Date;
}

/**
 * Why a clip asked for by the person was picked (services/clipDirect): the
 * run it came from, the prompt, who matched it (the AI, the transcript's
 * words, or the person's own selection), the lines that matched with their
 * time on the take, the words matched, and the AI's one-line reason.
 */
export interface IClipDirection {
  runId: string;
  prompt?: string;
  source: 'ai' | 'keyword' | 'selection';
  relevance?: number;
  lines: Array<{ text: string; atSec: number }>;
  terms: string[];
  reason?: string;
  at: Date;
}

/** A clip cut from the take's picture, or an audiogram (waveform over a background) made from its sound. */
export type ClipKind = 'video' | 'audiogram';

export interface IClip extends Document {
  recordingId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  /** Denormalised for "my clips" queries without joining through Project. */
  userId: mongoose.Types.ObjectId;

  /** Cut boundaries, seconds from the start of the source track. */
  startSec: number;
  endSec: number;

  /**
   * The person's own start and end, set in the review sheet before rendering.
   * `startSec`/`endSec` stay as the detector's suggestion (they are the key
   * that makes re-detection idempotent, and what Reset goes back to); a render
   * uses these when present. See services/clipAdjustService.effectiveClip.
   */
  adjustedStartSec?: number;
  adjustedEndSec?: number;
  /** Where the crop sits across the source: 0 left, 0.5 centre, 1 right. */
  cropBias?: number;
  /** Follow the speaker in the narrow shapes; absent: on where the take allows it (more than one person). */
  follow?: boolean;
  /** Auto-frame faces in the narrow shapes; absent: off. */
  autoFrame?: boolean;
  /** The face samples Auto-frame faces last looked at. */
  autoFrameCache?: IAutoFrameCache;
  /** Animated captions burned into every shape (utils/clipCaptions preset id); absent: no captions. */
  captionStyle?: string;
  /** Hook title, end card, auto-zoom and music (utils/clipExtras sanitizeExtras); absent: none. */
  extras?: ClipExtras;
  /** Absent: a video clip. */
  kind?: ClipKind;
  /** An audiogram's background, waveform, title and shapes (utils/audiogram). */
  audiogram?: AudiogramStyle;
  /** How far the render in flight is, 0..1. */
  renderProgress?: number;
  /** The render run allowed to write this clip (`<job id>:<attempt>`, services/jobAttempt.ts); a run that timed out or was replaced writes nothing. */
  renderAttempt?: string;
  /** What the file at `s3Key` was actually cut with, to tell when it is out of date. */
  rendered?: { startSec: number; endSec: number; cropBias: number };

  /** Verbatim transcript text inside the window. */
  transcript: string;
  /** Detector-generated title. Human-editable. */
  title: string;

  /**
   * 0-100. Deliberately NOT called "virality" — it is a heuristic ranking over
   * transcript signals, not a prediction of performance. The mock UI showed
   * invented virality numbers; this replaces them with something explainable.
   */
  score: number;
  /** The inputs behind `score`, kept so the UI can justify the ranking. */
  signals: IClipSignals;
  /** The window holds a moment the host marked while recording (K in the studio). */
  hostMarked: boolean;
  /** That mark, seconds from the start of the take. */
  markSec?: number;
  /** Why the detector picked it, strongest first, as shown on the card ("laughter", "loud moment"). */
  reasons?: string[];
  /** The AI moment score, when it has been run (absent: the transcript-only label is shown). */
  moment?: IClipMoment;
  /** Asked for by the person (a prompt, a length, a selection): why it was picked. Absent: an automatic suggestion. */
  direction?: IClipDirection;

  status: ClipStatus;

  /** Rendered media — only present once status is 'ready'. */
  s3Key?: string;
  s3Bucket?: string;
  url?: string;
  size?: number;
  /** Aspect the clip was rendered for, e.g. '9:16' (Shorts/Reels/TikTok). */
  aspectRatio?: string;
  /** Where the person will post it and in which shape (utils/platformFormats). Absent: the vertical default. */
  targets?: Target[];
  /** One file per shape the targets need. `s3Key`/`url`/`rendered` above mirror the main one. */
  renders?: IClipRender[];
  /** Storage key of a cover made in the thumbnail designer (services/thumbnails/). */
  thumbnail?: string;

  error?: string;

  /** Which detector version produced this, so old rows are re-scorable. */
  detectorVersion: string;
  /** Which renderer produced the media, so old cuts are re-renderable. */
  rendererVersion?: string;

  createdAt: Date;
  updatedAt: Date;
}

const ClipSignalsSchema = new Schema<IClipSignals>({
  paceRatio: { type: Number, required: true },
  hookCount: { type: Number, required: true, default: 0 },
  questionCount: { type: Number, required: true, default: 0 },
  meanConfidence: { type: Number, required: true, min: 0, max: 1 },
  durationSec: { type: Number, required: true },
  markBoost: { type: Number },
  avBoost: { type: Number },
  hookOpen: { type: Number },
  keywordCount: { type: Number },
  speakerTurns: { type: Number },
  speakers: { type: Number },
  av: { type: new Schema(Object.fromEntries(AV_KINDS.map((k) => [k, { type: Number }])), { _id: false }) },
}, { _id: false });

const ClipSchema = new Schema<IClip>(
  {
    recordingId: { type: Schema.Types.ObjectId, ref: 'Recording', required: true, index: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },

    startSec: { type: Number, required: true, min: 0 },
    endSec: { type: Number, required: true, min: 0 },

    adjustedStartSec: { type: Number, min: 0 },
    adjustedEndSec: { type: Number, min: 0 },
    cropBias: { type: Number, min: 0, max: 1 },
    follow: { type: Boolean },
    autoFrame: { type: Boolean },
    autoFrameCache: { type: Schema.Types.Mixed },
    captionStyle: { type: String, enum: CLIP_CAPTION_PRESETS.map((p) => p.id) },
    extras: { type: Schema.Types.Mixed },
    kind: { type: String, enum: ['video', 'audiogram'] },
    audiogram: {
      type: new Schema({
        formats: { type: [{ type: String, enum: [...AUDIOGRAM_ASPECTS] }], required: true },
        background: { type: String, required: true },
        image: { type: String, default: '' },
        wave: { type: String, enum: [...AUDIOGRAM_WAVES], required: true },
        waveColor: { type: String, required: true },
        title: { type: String, default: '' },
        speaker: { type: String, default: '' },
      }, { _id: false }),
    },
    renderProgress: { type: Number, min: 0, max: 1 },
    renderAttempt: { type: String },
    rendered: {
      type: new Schema({
        startSec: { type: Number, required: true },
        endSec: { type: Number, required: true },
        cropBias: { type: Number, required: true },
      }, { _id: false }),
    },

    transcript: { type: String, required: true },
    title: { type: String, required: true, trim: true },

    score: { type: Number, required: true, min: 0, max: 100, index: true },
    signals: { type: ClipSignalsSchema, required: true },
    hostMarked: { type: Boolean, default: false },
    markSec: { type: Number },
    reasons: { type: [String], default: undefined },
    moment: {
      type: new Schema({
        label: { type: String, required: true },
        score: { type: Number, required: true, min: 0, max: 100 },
        reason: { type: String, default: '' },
        hook: { type: String, default: '' },
        key: { type: String, required: true },
        model: { type: String, required: true },
        scoredAt: { type: Date, required: true },
      }, { _id: false }),
    },

    direction: {
      type: new Schema({
        runId: { type: String, required: true },
        prompt: { type: String, maxlength: 200 },
        source: { type: String, enum: ['ai', 'keyword', 'selection'], required: true },
        relevance: { type: Number, min: 0, max: 100 },
        lines: { type: [new Schema({ text: { type: String, maxlength: 600 }, atSec: Number }, { _id: false })], default: [] },
        terms: { type: [String], default: [] },
        reason: { type: String, maxlength: 200 },
        at: { type: Date, required: true },
      }, { _id: false }),
    },

    status: {
      type: String,
      enum: ['suggested', 'rendering', 'ready', 'error', 'discarded'],
      default: 'suggested',
      required: true,
      index: true,
    },

    s3Key: { type: String },
    thumbnail: { type: String },
    s3Bucket: { type: String },
    url: { type: String },
    size: { type: Number },
    aspectRatio: { type: String },
    targets: {
      type: [new Schema({
        platform: { type: String, enum: PLATFORMS.map((p) => p.id), required: true },
        aspect: { type: String, enum: [...ASPECT_ORDER], required: true },
      }, { _id: false })],
      default: undefined,
    },
    renders: {
      type: [new Schema({
        aspect: { type: String, enum: [...ASPECT_ORDER], required: true },
        s3Key: { type: String, required: true },
        url: { type: String, required: true },
        size: { type: Number, required: true },
        width: { type: Number, required: true },
        height: { type: Number, required: true },
        startSec: { type: Number, required: true },
        endSec: { type: Number, required: true },
        cropBias: { type: Number, required: true },
        rendererVersion: { type: String, required: true },
        follow: { type: Boolean },
        followKeys: { type: [[Number]], default: undefined },
        autoFrame: { type: Boolean },
        frameKeys: { type: [[Number]], default: undefined },
        layout: { type: String, enum: ['split'] },
        badge: { type: Boolean },
        captions: { type: String },
        look: { type: String },
        extras: { type: String },
      }, { _id: false })],
      default: undefined,
    },

    error: { type: String },

    detectorVersion: { type: String, required: true },
    rendererVersion: { type: String },
  },
  { timestamps: true },
);

// The primary read: best clips for a recording, highest score first.
ClipSchema.index({ recordingId: 1, score: -1 });
// One directed run's clips (GET /api/clips?run=).
ClipSchema.index({ 'direction.runId': 1 }, { sparse: true });
// "My clips" across the library, newest first.
ClipSchema.index({ userId: 1, createdAt: -1 });
// Today's "moments to review" (GET /api/clips?status=suggested): best first without reading and sorting every clip of the person.
ClipSchema.index({ userId: 1, status: 1, score: -1, createdAt: -1 });
// Re-detection is idempotent: one clip per (recording, window, detector).
ClipSchema.index(
  { recordingId: 1, startSec: 1, endSec: 1, detectorVersion: 1 },
  { unique: true },
);

ClipSchema.pre('validate', function (next) {
  if (this.endSec <= this.startSec) {
    next(new Error('Clip endSec must be greater than startSec'));
    return;
  }
  next();
});

export const Clip = mongoose.models.Clip || mongoose.model<IClip>('Clip', ClipSchema);
