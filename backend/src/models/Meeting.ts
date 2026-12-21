import mongoose, { Document, Schema } from 'mongoose';
import { withSoftDelete, type ISoftDeleted } from './trash';

/**
 * One meeting held in a session of kind 'meeting': the live transcript and
 * nothing else. No audio or video is ever stored; each line is text with the
 * speaker and its time from the start of the meeting (services/meetingLive.ts).
 * Owned by the session's host. Deleted by the host, with the session, or with
 * the host's account (docs/legal/DATA_RETENTION.md).
 */

export interface IMeetingLine {
  id: string;
  userId: string;
  name: string;
  /** Milliseconds from the start of the meeting. */
  startMs: number;
  endMs: number;
  text: string;
  /** Said in a breakout room (utils/breakouts.ts roomOfPerson): its id and name. Unset = the main room. */
  roomId?: string;
  room?: string;
  /** Breakout lines only: who was in that room when it was said, the only guests who may read it (utils/meetingRoomLines.ts). Never sent to a browser. */
  audience?: string[];
}

export interface IMeetingNoteItem { id: string; text: string; lineId?: string; startMs?: number; /** The breakout room its line was said in. */ room?: string }
export interface IMeetingAction extends IMeetingNoteItem {
  owner?: string;
  ownerUserId?: string;
  /** yyyy-mm-dd when a date was said or set. */
  due?: string;
  /** The words that gave the date ("by Friday"). */
  dueText?: string;
  done: boolean;
}
export interface IMeetingNotes {
  summary: string;
  decisions: IMeetingNoteItem[];
  actions: IMeetingAction[];
  /** auto: read from the transcript by rules; ai: written by the language model; edited: changed by a person after. */
  source: 'auto' | 'ai' | 'edited';
  writtenAt: Date;
  editedAt?: Date;
}

/** The host's follow-up email (services/meetingFollowUp.ts): a draft until sent; nothing leaves without the host pressing Send. */
export interface IMeetingFollowUp {
  subject: string;
  body: string;
  /** User ids the host ticked as recipients. */
  to: string[];
  source: 'template' | 'ai' | 'edited';
  savedAt: Date;
  sentAt?: Date;
  /** User ids it went to on the last send. */
  sentTo?: string[];
}

/** A reminder email to an action item's owner on the morning it is due (services/meetingReminders.ts). */
export interface IMeetingReminder {
  actionId: string;
  ownerUserId: string;
  /** The due day it was set for (yyyy-mm-dd); a changed date moves the reminder. */
  due: string;
  /** When it goes: 9:00 on the due day in the meeting's time zone. */
  at: Date;
  sentAt?: Date;
}

export interface IMeeting extends Document, ISoftDeleted {
  sessionId: mongoose.Types.ObjectId;
  /** The workspace whose meeting policy governs it (utils/meetingPolicy.ts), fixed when it starts; unset on meetings from before policies until the retention sweep fills it. */
  workspaceId?: mongoose.Types.ObjectId;
  /** The session's host: the owner of the transcript. */
  userId: mongoose.Types.ObjectId;
  name: string;
  status: 'live' | 'ended';
  startedAt: Date;
  endedAt?: Date;
  /** Detected from the first words and kept, so short chunks do not flip language. */
  language?: string;
  paused: boolean;
  /**
   * False while the meeting is a plain call (mtg-plain-call): no audio is taken, no assistant, no AI notice.
   * Copied from Session.meetingNotes at start; only the host or a producer turns it on, never back off (that is Pause).
   * Meetings from before the choice read true (schema default).
   */
  notesOn: boolean;
  /** When and by whom notes were turned on during the call. */
  notesOnAt?: Date;
  notesOnBy?: string;
  /** Pauses as offsets from the start; an open pause has toMs unset. */
  pauses: Array<{ fromMs: number; toMs?: number }>;
  /** People who chose not to be transcribed: their mic is never sent. */
  optedOut: string[];
  /** Everyone whose words are in the transcript, with the name they had. */
  people: Array<{ userId: string; name: string }>;
  lines: IMeetingLine[];
  /** Summary, decisions and action items (utils/meetingNotes.ts); unset until saved, read from the transcript meanwhile. */
  notes?: IMeetingNotes;
  /** Teammates who opened the host's share link; they may read the meeting (services/meetingReaders.ts). */
  sharedWith: string[];
  /** The share link's token while the link is on (plain, like a session's invite link). */
  shareToken?: string;
  /** The live assistant (utils/meetingAssistant.ts): on or off, and who may ask. Unset = on, everyone signed in. */
  assistant?: { enabled: boolean; who: 'host' | 'everyone' };
  followUp?: IMeetingFollowUp;
  reminders: IMeetingReminder[];
  /** People who said "don't remember this meeting" (services/meetingMemory.ts); the host remembers it unless listed here. */
  memoryOff: string[];
  /** People other than the host who chose to keep this meeting in their own memory. */
  memoryOn: string[];
  /**
   * The co-hosts during the meeting (the host always counts): saved when breakout rooms open and when the
   * meeting ends, so someone promoted afterwards never reads its rooms (services/meetingReaders.ts isMeetingCrew).
   * Unset on meetings from before 2026-12-18.
   */
  crew?: string[];
  /** People who asked that what they say is not kept in anyone's meeting memory (services/meetingMemory.ts drops their lines and facts about them). */
  unremembered: string[];
  createdAt: Date;
  updatedAt: Date;
}

/** A ceiling far above a working day of talk, so one document stays well under Mongo's 16 MB. */
export const MAX_MEETING_LINES = 20000;

const MeetingSchema = new Schema<IMeeting>(
  {
    sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true, index: true },
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace' },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    status: { type: String, enum: ['live', 'ended'], default: 'live' },
    startedAt: { type: Date, required: true, default: Date.now },
    endedAt: { type: Date },
    language: { type: String },
    paused: { type: Boolean, default: false },
    notesOn: { type: Boolean, default: true },
    notesOnAt: { type: Date },
    notesOnBy: { type: String },
    pauses: { type: [{ _id: false, fromMs: Number, toMs: Number }], default: [] },
    optedOut: { type: [String], default: [] },
    people: { type: [{ _id: false, userId: String, name: String }], default: [] },
    lines: {
      type: [{ _id: false, id: String, userId: String, name: String, startMs: Number, endMs: Number, text: String, roomId: String, room: String, audience: { type: [String], default: undefined } }],
      default: [],
    },
    notes: {
      type: {
        _id: false,
        summary: String,
        decisions: [{ _id: false, id: String, text: String, lineId: String, startMs: Number, room: String }],
        actions: [{ _id: false, id: String, text: String, lineId: String, startMs: Number, room: String, owner: String, ownerUserId: String, due: String, dueText: String, done: Boolean }],
        source: { type: String, enum: ['auto', 'ai', 'edited'] },
        writtenAt: Date,
        editedAt: Date,
      },
      default: undefined,
    },
    sharedWith: { type: [String], default: [] },
    shareToken: { type: String },
    assistant: { type: { _id: false, enabled: Boolean, who: { type: String, enum: ['host', 'everyone'] } }, default: undefined },
    followUp: {
      type: {
        _id: false, subject: String, body: String, to: [String],
        source: { type: String, enum: ['template', 'ai', 'edited'] }, savedAt: Date, sentAt: Date, sentTo: [String],
      },
      default: undefined,
    },
    reminders: { type: [{ _id: false, actionId: String, ownerUserId: String, due: String, at: Date, sentAt: Date }], default: [] },
    memoryOff: { type: [String], default: [] },
    memoryOn: { type: [String], default: [] },
    crew: { type: [String], default: undefined },
    unremembered: { type: [String], default: [] },
  },
  { timestamps: true },
);

MeetingSchema.index({ userId: 1, startedAt: -1 });
MeetingSchema.index({ sessionId: 1, status: 1 });
MeetingSchema.index({ sharedWith: 1 });
// The retention purge: a workspace's ended meetings by end time.
MeetingSchema.index({ workspaceId: 1, endedAt: 1 });
MeetingSchema.index({ shareToken: 1 }, { sparse: true });
// At most one live meeting per session, across every backend instance (services/meetingLive.ts
// handles the duplicate-key answer; services/meetingLiveDedupe.ts clears older duplicates at start-up).
export const ONE_LIVE_INDEX = 'one_live_meeting_per_session';
MeetingSchema.index({ sessionId: 1 }, { name: ONE_LIVE_INDEX, unique: true, partialFilterExpression: { status: 'live' } });

export { MeetingSchema };
// The Trash (agent-soft-delete, models/trash.ts): hidden from every read while deleted.
withSoftDelete(MeetingSchema);
export default mongoose.model<IMeeting>('Meeting', MeetingSchema);
