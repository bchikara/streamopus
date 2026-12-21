import mongoose, { Document, Schema } from 'mongoose';
import { randomBytes } from 'crypto';
import type { RepeatFreq } from '../utils/recurrence';

/**
 * A repeating booking (recurring sessions, docs/UX_IMPROVEMENT_BACKLOG.md P1-4).
 * It belongs to a show (Project, "Studio"): every occurrence is an ordinary
 * Session of that show with its own join link, invite list and reminders,
 * made ahead on a rolling window (services/series/occurrences.ts, the
 * `session-series` queue). The series keeps what the next occurrences are
 * made from, one calendar event per invited person (an RRULE, UID
 * `series-<id>-<email>@cue`, SEQUENCE `inviteSequence`) and a link
 * (`shareToken`) that opens whichever occurrence is current. "This and
 * following" edits end this series (`rule.until`/`count`) and start a new one
 * (`splitFrom`), as Google Calendar does.
 */

export interface ISessionSeries extends Document {
  userId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  name: string;
  description?: string;
  kind: 'show' | 'meeting';
  /** Each date's meeting starting state (Session.meetingNotes); unset = notes on. */
  meetingNotes?: 'off' | 'on';
  /** Where each date streams (Session.live.setupId, services/bookingSetup.ts): one of the booker's own setups; never on a meeting. */
  setupId?: mongoose.Types.ObjectId;
  timezone: string;
  startTime: string;
  endTime: string;
  rule: { freq: RepeatFreq; startDate: string; until?: string; count?: number };
  invitees: Array<{ email: string; role: 'guest' | 'audience' | 'producer'; invitedAt?: Date }>;
  shareToken: string;
  producerToken?: string;
  status: 'active' | 'cancelled';
  inviteSequence: number;
  /** Highest occurrence index made so far (-1: none). Advanced with a conditional update, so two passes never make the same one. */
  lastIndex: number;
  /** Original days of cancelled occurrences (EXDATE). */
  exdates: string[];
  splitFrom?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const SessionSeriesSchema = new Schema<ISessionSeries>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 200 },
  description: { type: String, trim: true, maxlength: 2000 },
  kind: { type: String, enum: ['show', 'meeting'], default: 'show' },
  meetingNotes: { type: String, enum: ['off', 'on'] },
  setupId: { type: Schema.Types.ObjectId, ref: 'Setup' },
  timezone: { type: String, required: true },
  startTime: { type: String, required: true },
  endTime: { type: String, required: true },
  rule: {
    freq: { type: String, enum: ['weekly', 'biweekly', 'monthly'], required: true },
    startDate: { type: String, required: true },
    until: { type: String },
    count: { type: Number },
  },
  invitees: [{
    _id: false,
    email: { type: String, required: true, lowercase: true, trim: true },
    role: { type: String, enum: ['guest', 'audience', 'producer'], required: true },
    invitedAt: { type: Date },
  }],
  shareToken: { type: String, unique: true, default: () => randomBytes(12).toString('base64url') },
  producerToken: { type: String, unique: true, sparse: true },
  status: { type: String, enum: ['active', 'cancelled'], default: 'active', index: true },
  inviteSequence: { type: Number, default: 0 },
  lastIndex: { type: Number, default: -1 },
  exdates: { type: [String], default: [] },
  splitFrom: { type: Schema.Types.ObjectId, ref: 'SessionSeries' },
}, { timestamps: true, toJSON: { virtuals: true }, toObject: { virtuals: true } });

export const SessionSeries = mongoose.model<ISessionSeries>('SessionSeries', SessionSeriesSchema, 'sessionseries');
