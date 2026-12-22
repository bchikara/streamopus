import mongoose, { Document, Schema } from 'mongoose';
import { withSoftDelete, type ISoftDeleted } from './trash';
import { randomBytes } from 'crypto';

export interface ISession extends Document, ISoftDeleted {
  userId: mongoose.Types.ObjectId;
  projectId?: mongoose.Types.ObjectId;
  name: string;
  /** 'meeting': a team meeting with a live transcript and nothing recorded (services/meetingLive.ts). Missing means 'show'. */
  kind?: 'show' | 'meeting';
  /** A meeting's starting state (mtg-plain-call, utils/meetingRules.ts): 'off' = a plain call until the host turns notes on; unset (older sessions) = notes on. */
  meetingNotes?: 'off' | 'on';
  date: Date;
  startTime: string;
  endTime: string;
  timezone: string;
  description?: string;
  invitees: Array<{
    email: string;
    role: 'guest' | 'audience' | 'producer';
    /** When Cue last emailed this person the invite. */
    invitedAt?: Date;
    /** They used "Stop reminders for this session" (services/email/unsubscribe.ts); invites and changes still go. */
    remindersOffAt?: Date;
  }>;
  /** Reminder emails already sent for the current time (cleared when the booking moves). */
  remindersSent?: { day?: Date; hour?: Date };
  /** SEQUENCE of the calendar events sent for this booking; raised on every move, cancellation or removal. */
  inviteSequence?: number;
  preRecordedContent: boolean;
  audienceRegistration: boolean;
  liveStreamDestinations: boolean;
  /** Recording ids chosen to play as pre-recorded content during the session. */
  preRecordedMediaIds: mongoose.Types.ObjectId[];
  /** Connected platforms selected to auto-stream this session to. */
  streamDestinations: string[];
  /** Public share token — guests open /join/<token> to enter without an account. */
  shareToken: string;
  /** A second link that seats whoever opens it as a producer. Made on first ask. */
  producerToken?: string;
  status: 'scheduled' | 'waiting' | 'active' | 'ended' | 'cancelled';

  // New fields for streaming
  startedAt?: Date; // When session actually became active
  endedAt?: Date;

  // Recording state (for distributed recording)
  recordingActive: boolean;
  recordingStartTime?: Date; // When recording was started
  recordingEndTime?: Date;
  activeRecordingId?: string;
  recordingQuality?: {
    videoQuality: string;
    audioQuality: string;
  };
  /** Also save the finished show (the composited program) with each take. Off unless the host turns it on. */
  recordProgram?: boolean;
  /** Audio only: takes save each person's mic and never their camera or screen (services/recordingMode.ts). */
  audioOnly?: boolean;
  /** The running take's music facts (utils/musicFilter.ts), copied to its Recording; read by the program recording. */
  recordingMusic?: { takeId?: string; out?: boolean; computerSound?: boolean };
  /** Takes started while audio only was on; their uploads are held to it even if the switch changes later. */
  audioOnlyTakeIds?: string[];
  /** The 3-2-1 before a take, shown to everyone; endsAt is when recording starts (services/takeControl.ts). */
  recordingCountdown?: { endsAt: Date; seconds: number };
  /** The running take is paused since this moment; its earlier pauses are in recordingPauses. */
  recordingPausedAt?: Date;
  recordingPauses?: Array<{ from: Date; to: Date }>;
  /** The crew turned on the live transcript: on-stage mics are transcribed while a take records (services/liveTranscript/). */
  liveTranscript?: boolean;
  /** Finished takes' pauses as cuts on their timeline, kept until the take is assembled (bounded). */
  takePauses?: Array<{ takeId: string; cuts: Array<{ atSec: number; durationSec: number }> }>;
  /** The server recording of the program for the take being recorded (services/programRecording.ts). */
  programRecording?: { egressId: string; recordingId: string; key: string; startedAt: Date };
  /** The server's backup copy of each person during the running take (services/backupCopy/). */
  backupCopies?: Array<{ id: string; userId: string; takeId: string; state: 'starting' | 'running' | 'ended'; egressId?: string; key?: string; startedAt: Date }>;

  // Participant event tracking (for distributed recording sync)
  participantEvents: Array<{
    participantId: string;
    event: 'joined' | 'left' | 'reconnected' | 'disconnected';
    timestamp: Date; // Absolute timestamp
    sessionOffset: number; // Milliseconds from session start
  }>;

  // Session settings
  settings: {
    waitingRoomEnabled: boolean;
    autoRecord: boolean;
    allowGuestVideo: boolean;
    allowGuestAudio: boolean;
    maxParticipants: number;
  };

  /**
   * Who may enter this session besides its owner. Filled when someone opens
   * the join link and enters: an account-free guest or a signed-in invitee.
   * The owner is never listed. The studio, the LiveKit token and uploads all
   * check this list.
   */
  /** Readable address: /studio/<slug> (services/sessionSlug.ts). */
  slug?: string;
  /** One date of a repeating booking (models/SessionSeries.ts): its series, its number in it, its original day and whether it was changed on its own ("this one"). */
  seriesId?: mongoose.Types.ObjectId;
  seriesIndex?: number;
  seriesDate?: string;
  seriesDetached?: boolean;
  /** People the host or a producer removed; the join link does not let them back in. */
  removed?: mongoose.Types.ObjectId[];
  /** What guests may do (services/guestPermissions.ts). Missing means allowed. */
  guestCan?: { screen?: boolean; chat?: boolean; unmute?: boolean };
  /** Guests the host asked to unmute while guests cannot unmute themselves. */
  mayUnmute?: mongoose.Types.ObjectId[];
  /** Guests the host asked onto the stage who have not agreed to be recorded yet: they stay backstage until they do (utils/recordingConsent.ts). */
  stageAsk?: mongoose.Types.ObjectId[];
  /** A private run-through before going live (utils/rehearsal.ts); `rehearsalTakeIds` are takes recorded in one. */
  rehearsal?: { on: boolean; record: boolean; since: Date };
  rehearsalTakeIds?: string[];
  /** Raised hands in the order they went up; who is spotlit in the stream; presenters: guests who may share a screen, advance slides and draw on them (utils/attendeeControls.ts, utils/presenter.ts). */
  hands?: Array<{ userId: mongoose.Types.ObjectId; at: Date }>;
  spotlight?: mongoose.Types.ObjectId | null;
  /** The lock, the waiting room and Ask to join (unset = on), for meetings and studios (utils/meetingRoom.ts). */
  meetingRoom?: { locked?: boolean; waitingRoom?: boolean; askToJoin?: boolean };
  /** People knocking; they hold no seat until admitted (services/meetingLobby.ts). `source: 'ask'` = asked from the studio address. */
  waiting?: Array<{ userId: mongoose.Types.ObjectId; name: string; at: Date; role: 'producer' | 'guest'; via?: 'link' | 'invite'; linkHash?: string; source?: 'ask' }>;
  /** People the host turned away from the waiting room; they may not knock again (kept apart so they never fill the list's cap). */
  lobbyDenied?: mongoose.Types.ObjectId[];
  /** People turned away after asking to join, and when: they may ask again after ASK_COOLDOWN_MS (utils/meetingRoom.ts). */
  askDenied?: Array<{ userId: mongoose.Types.ObjectId; at: Date }>;
  presenters?: mongoose.Types.ObjectId[];
  crew: Array<{
    userId: mongoose.Types.ObjectId;
    name: string;
    role: 'producer' | 'guest';
    joinedAt: Date;
    /** Signed-in members only, to match them to email invites. Host-only. */
    email?: string;
    /** Last camera and mic check from the green room, as that device saw it. */
    check?: { camera: boolean; mic: boolean; headphones?: boolean | null; uplinkMbps?: number; at: Date };
  }>;
  /**
   * Crew guests currently on stage (seen, heard, recorded). The host is always
   * on stage and is not listed. Everyone else in the room is backstage. Kept on
   * the session so a reload or dropped connection returns people to their place.
   */
  stage: mongoose.Types.ObjectId[];
  /**
   * Where people sit in the stream's grid (host included) and how each one is
   * framed: Fill or Fit and the crop's focus point in percent. Set by dragging
   * one person onto another in the studio (StreamYard's swap), per session
   * because the people change from show to show.
   */
  seats?: { order: mongoose.Types.ObjectId[]; look: Array<{ userId: mongoose.Types.ObjectId; fit: 'fill' | 'fit'; fx: number; fy: number; flip?: boolean }> };
  /** What the stream shows right now: a setup and one of its scenes. */
  /**
   * The setup and scene on screen. `pinned` is no longer written: saved scene
   * edits show at once, and a leftover pin is dropped (services/stageState.ts onAirVersion).
   */
  live?: { setupId?: mongoose.Types.ObjectId; sceneId?: string; pinned?: { sceneId: string; scene: unknown; at: Date };
    /** Server time (ms) this scene went on air, so every renderer starts its in animations together. */
    at?: number };
  /** Which picture each click-to-advance slideshow shows right now, by layer id (socket slide:set); survives scene switches. */
  slides?: Record<string, number>;
  /** What the code and 3D sources show right now, by layer id (socket source:set, utils/liveSources.ts); the code typed live is kept with the session. */
  liveSources?: Record<string, unknown>;
  /** The program mix: each person's, the soundboard's, music's and the master level in the stream (utils/programMix.ts, socket mix:set). */
  mix?: unknown;
  /** What the host left out of each person's own tracks (utils/recordSelection.ts, socket record:select); only people with something left out. */
  recordSkip?: Array<{ userId: unknown; sources: string[] }>;
  /** The selection as it was when the running take started; take segment uploads are checked against it. */
  recordingSkip?: { takeId?: string; skip?: Array<{ userId: unknown; sources: string[] }> };
  /** Every take of this session with its selection and changes, newest last (at most MAX_TAKE_STAMPS); take assembly reads it (utils/recordSelection.ts streamPlan). */
  recordingTakes?: Array<{ takeId: string; skip?: Array<{ userId: unknown; sources: string[] }>; /** Changes during the take, on its clock (utils/recordSelection.ts). */ changes?: Array<{ atMs: number; userId: unknown; source: string; recorded: boolean }> }>;
  /** Mix-minus: guests hear the program mix (the Mixer's levels) without themselves (socket mix:minus). */
  mixMinus?: boolean;
  /** Each person's live mic processing as their browser reports it (utils/liveAudio.ts, socket audio:state), by user id. */
  audioReports?: unknown;
  /** Voice effects: guests may use them while `guests` (socket voicefx:allow; host and producers always may). */
  voiceFx?: { guests?: boolean };
  /**
   * A producer's scene edits for this session only (utils/sceneOverlay.ts): a
   * patch laid over the setup `setupId` while it is the session's setup.
   * `rev` counts its writes (conflict check); cleared when the show ends.
   */
  sceneOverlay?: { setupId: mongoose.Types.ObjectId; patch: unknown; rev: number; by?: mongoose.Types.ObjectId; at?: Date };
  /** The live show state (utils/showState.ts): lower third, countdown, goal, ticker, clean feed. Never written to the setup. */
  show?: unknown;

  // Active participants (denormalized for quick access)
  participants: Array<{
    userId: mongoose.Types.ObjectId | string;
    socketId: string;
    role: 'host' | 'producer' | 'guest';
    isCameraOn: boolean;
    isMicOn: boolean;
  }>;

  // Active streams (denormalized for quick access)
  activeStreams: Array<{
    userId: mongoose.Types.ObjectId | string;
    streamKey: string;
    hlsUrl: string;
    startedAt: Date;
  }>;

  // Script content for teleprompter
  script?: string;

  createdAt: Date;
  updatedAt: Date;
}

const SessionSchema = new Schema<ISession>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    projectId: {
      type: Schema.Types.ObjectId,
      ref: 'Project',
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    kind: { type: String, enum: ['show', 'meeting'], default: 'show' },
    meetingNotes: { type: String, enum: ['off', 'on'] },
    date: {
      type: Date,
      required: true,
    },
    startTime: {
      type: String,
      required: true,
    },
    endTime: {
      type: String,
      required: true,
    },
    timezone: {
      type: String,
      required: true,
      default: 'America/New_York',
    },
    description: {
      type: String,
      trim: true,
    },
    invitees: [
      {
        email: {
          type: String,
          required: true,
        },
        role: {
          type: String,
          enum: ['guest', 'audience', 'producer'],
          required: true,
        },
        invitedAt: { type: Date },
        remindersOffAt: { type: Date },
      },
    ],
    remindersSent: { day: { type: Date }, hour: { type: Date } },
    inviteSequence: { type: Number, default: 0 },
    preRecordedContent: {
      type: Boolean,
      default: false,
    },
    audienceRegistration: {
      type: Boolean,
      default: false,
    },
    liveStreamDestinations: {
      type: Boolean,
      default: false,
    },
    preRecordedMediaIds: [{
      type: Schema.Types.ObjectId,
      ref: 'Recording',
      default: [],
    }],
    streamDestinations: [{
      type: String,
      default: [],
    }],
    shareToken: {
      type: String,
      unique: true,
      index: true,
      default: () => randomBytes(9).toString('base64url'), // ~12-char URL-safe id
    },
    producerToken: {
      type: String,
      unique: true,
      sparse: true,
    },
    status: {
      type: String,
      enum: ['scheduled', 'waiting', 'active', 'ended', 'cancelled'],
      default: 'scheduled',
    },
    startedAt: {
      type: Date,
    },
    endedAt: {
      type: Date,
    },
    recordingActive: {
      type: Boolean,
      default: false,
    },
    recordingStartTime: {
      type: Date,
    },
    recordingEndTime: {
      type: Date,
    },
    activeRecordingId: {
      type: String,
    },
    recordingQuality: {
      videoQuality: String,
      audioQuality: String,
    },
    recordProgram: { type: Boolean, default: false },
    audioOnly: { type: Boolean, default: false },
    audioOnlyTakeIds: { type: [String], default: undefined },
    recordingMusic: { takeId: { type: String }, out: { type: Boolean }, computerSound: { type: Boolean } },
    recordingCountdown: { endsAt: Date, seconds: Number },
    recordingPausedAt: { type: Date },
    recordingPauses: { type: [{ _id: false, from: Date, to: Date }], default: undefined },
    liveTranscript: { type: Boolean, default: undefined },
    takePauses: { type: [{ _id: false, takeId: String, cuts: [{ _id: false, atSec: Number, durationSec: Number }] }], default: undefined },
    backupCopies: { type: [{ _id: false, id: String, userId: String, takeId: String, state: String, egressId: String, key: String, startedAt: Date }], default: undefined },
    programRecording: {
      egressId: String,
      recordingId: String,
      key: String,
      startedAt: Date,
    },
    participantEvents: [
      {
        participantId: {
          type: String,
          required: true,
        },
        event: {
          type: String,
          enum: ['joined', 'left', 'reconnected', 'disconnected'],
          required: true,
        },
        timestamp: {
          type: Date,
          required: true,
          default: Date.now,
        },
        sessionOffset: {
          type: Number,
          required: true,
        },
      },
    ],
    settings: {
      waitingRoomEnabled: {
        type: Boolean,
        default: true,
      },
      autoRecord: {
        type: Boolean,
        default: false,
      },
      allowGuestVideo: {
        type: Boolean,
        default: true,
      },
      allowGuestAudio: {
        type: Boolean,
        default: true,
      },
      maxParticipants: {
        type: Number,
        default: 100,
      },
    },
    stage: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    seats: {
      order: [{ type: Schema.Types.ObjectId, ref: 'User' }],
      look: [{
        _id: false,
        userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        fit: { type: String, enum: ['fill', 'fit'], default: 'fill' },
        fx: { type: Number, min: 0, max: 100, default: 50 },
        fy: { type: Number, min: 0, max: 100, default: 50 },
        flip: { type: Boolean, default: false },
      }],
    },
    live: {
      setupId: { type: Schema.Types.ObjectId, ref: 'Setup' },
      sceneId: { type: String },
      pinned: { type: Schema.Types.Mixed },
      at: { type: Number },
    },
    slides: { type: Schema.Types.Mixed },
    liveSources: { type: Schema.Types.Mixed },
    mix: { type: Schema.Types.Mixed },
    recordSkip: { type: [{ _id: false, userId: { type: Schema.Types.ObjectId, ref: 'User' }, sources: [String] }], default: undefined },
    recordingSkip: { takeId: { type: String }, skip: { type: [{ _id: false, userId: { type: Schema.Types.ObjectId }, sources: [String] }], default: undefined } },
    mixMinus: { type: Boolean },
    audioReports: { type: Schema.Types.Mixed },
    voiceFx: { guests: { type: Boolean } },
    recordingTakes: { type: [{ _id: false, takeId: { type: String }, changes: { type: [{ _id: false, atMs: Number, userId: { type: Schema.Types.ObjectId }, source: String, recorded: Boolean }], default: undefined }, skip: { type: [{ _id: false, userId: { type: Schema.Types.ObjectId }, sources: [String] }], default: undefined } }], default: undefined },
    sceneOverlay: { type: Schema.Types.Mixed },
    show: { type: Schema.Types.Mixed },
    slug: { type: String, trim: true, lowercase: true },
    seriesId: { type: Schema.Types.ObjectId, ref: 'SessionSeries' },
    seriesIndex: { type: Number },
    seriesDate: { type: String },
    seriesDetached: { type: Boolean },
    removed: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    guestCan: { screen: { type: Boolean, default: true }, chat: { type: Boolean, default: true }, unmute: { type: Boolean, default: true } },
    mayUnmute: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    stageAsk: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    rehearsal: { type: Schema.Types.Mixed },
    rehearsalTakeIds: [{ type: String }],
    hands: [{ _id: false, userId: { type: Schema.Types.ObjectId, ref: 'User' }, at: { type: Date } }],
    spotlight: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    meetingRoom: { _id: false, locked: { type: Boolean, default: false }, waitingRoom: { type: Boolean, default: false }, askToJoin: { type: Boolean } },
    waiting: [{ _id: false, userId: { type: Schema.Types.ObjectId, ref: 'User' }, name: String, at: Date, role: { type: String, enum: ['producer', 'guest'], default: 'guest' }, via: { type: String, enum: ['link', 'invite'] }, linkHash: String, source: { type: String, enum: ['ask'] } }],
    lobbyDenied: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    askDenied: [{ _id: false, userId: { type: Schema.Types.ObjectId, ref: 'User' }, at: Date }],
    presenters: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    crew: [
      {
        _id: false,
        userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        name: { type: String, required: true, trim: true, maxlength: 60 },
        role: { type: String, enum: ['producer', 'guest'], required: true },
        joinedAt: { type: Date, default: Date.now },
        email: { type: String, lowercase: true, trim: true },
        check: {
          camera: { type: Boolean },
          mic: { type: Boolean },
          headphones: { type: Boolean, default: null },
          uplinkMbps: { type: Number },
          at: { type: Date },
        },
      },
    ],
    participants: [
      {
        userId: {
          type: Schema.Types.Mixed, // Can be ObjectId or string for guests
        },
        socketId: {
          type: String,
          required: true,
        },
        role: {
          type: String,
          enum: ['host', 'producer', 'guest'],
          required: true,
        },
        isCameraOn: {
          type: Boolean,
          default: true,
        },
        isMicOn: {
          type: Boolean,
          default: true,
        },
      },
    ],
    activeStreams: [
      {
        userId: {
          type: Schema.Types.Mixed,
        },
        streamKey: {
          type: String,
          required: true,
        },
        hlsUrl: {
          type: String,
          required: true,
        },
        startedAt: {
          type: Date,
          default: Date.now,
        },
      },
    ],
    script: {
      type: String,
      default: '',
    },
  },
  {
    timestamps: true,
    // Expose the virtual `id` (string form of `_id`) when serialized to JSON,
    // so REST responses carry `id` — the whole frontend reads `session.id`,
    // not `_id`. Without this, raw-doc responses only had `_id`.
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// Index for querying user sessions
SessionSchema.index({ userId: 1, createdAt: -1 });
SessionSchema.index({ userId: 1, status: 1 });
// The invite-reminder loop (services/inviteReminders.ts): scheduled sessions in a date window. Scanned every session before (load test 2026-12-10).
SessionSchema.index({ status: 1, date: 1 });
SessionSchema.index({ 'crew.userId': 1 });
SessionSchema.index({ slug: 1 }, { unique: true, sparse: true });
// One session per occurrence: two rolling-window passes racing cannot make the same date twice.
SessionSchema.index({ seriesId: 1, seriesIndex: 1 }, { unique: true, partialFilterExpression: { seriesId: { $exists: true } } });

// The Trash (agent-soft-delete, models/trash.ts): hidden from every read while deleted.
withSoftDelete(SessionSchema);
export default mongoose.model<ISession>('Session', SessionSchema);
