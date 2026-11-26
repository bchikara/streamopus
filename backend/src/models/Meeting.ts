import mongoose, { Document, Schema } from 'mongoose';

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
}

export interface IMeeting extends Document {
  sessionId: mongoose.Types.ObjectId;
  /** The session's host: the owner of the transcript. */
  userId: mongoose.Types.ObjectId;
  name: string;
  status: 'live' | 'ended';
  startedAt: Date;
  endedAt?: Date;
  /** Detected from the first words and kept, so short chunks do not flip language. */
  language?: string;
  paused: boolean;
  /** Pauses as offsets from the start; an open pause has toMs unset. */
  pauses: Array<{ fromMs: number; toMs?: number }>;
  /** People who chose not to be transcribed: their mic is never sent. */
  optedOut: string[];
  /** Everyone whose words are in the transcript, with the name they had. */
  people: Array<{ userId: string; name: string }>;
  lines: IMeetingLine[];
  createdAt: Date;
  updatedAt: Date;
}

/** A ceiling far above a working day of talk, so one document stays well under Mongo's 16 MB. */
export const MAX_MEETING_LINES = 20000;

const MeetingSchema = new Schema<IMeeting>(
  {
    sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    status: { type: String, enum: ['live', 'ended'], default: 'live' },
    startedAt: { type: Date, required: true, default: Date.now },
    endedAt: { type: Date },
    language: { type: String },
    paused: { type: Boolean, default: false },
    pauses: { type: [{ _id: false, fromMs: Number, toMs: Number }], default: [] },
    optedOut: { type: [String], default: [] },
    people: { type: [{ _id: false, userId: String, name: String }], default: [] },
    lines: {
      type: [{ _id: false, id: String, userId: String, name: String, startMs: Number, endMs: Number, text: String }],
      default: [],
    },
  },
  { timestamps: true },
);

MeetingSchema.index({ userId: 1, startedAt: -1 });
MeetingSchema.index({ sessionId: 1, status: 1 });

export default mongoose.model<IMeeting>('Meeting', MeetingSchema);
