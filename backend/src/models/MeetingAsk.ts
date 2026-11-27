import mongoose, { Document, Schema } from 'mongoose';

/**
 * One question asked of the meeting assistant during a live meeting
 * (services/meetingAssistant.ts) and its answer. Private to the person who
 * asked until they share it to the meeting's chat. Text only: a spoken
 * question's audio is never stored. Deleted after 90 days (TTL), with the
 * meeting, the session, or the asker's account (docs/legal/DATA_RETENTION.md).
 */

export interface IMeetingAskItem { text: string; lineId?: string; startMs?: number; speaker?: string; owner?: string; due?: string }
export interface IMeetingAskSource { meetingId: string; meeting: string; lineId: string; startMs: number; speaker: string; text: string }

export interface IMeetingAsk extends Document {
  meetingId: mongoose.Types.ObjectId;
  sessionId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  name: string;
  question: string;
  via: 'text' | 'voice';
  /** ai: written by the language model; rules: read from the transcript by rules (no key, or the model failed). */
  mode: 'ai' | 'rules';
  intent: 'actions' | 'summary' | 'search';
  answer: string;
  items: IMeetingAskItem[];
  /** Moments from the asker's past meetings that matched. */
  past: IMeetingAskSource[];
  sharedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export const ASK_KEEP_DAYS = 90;

const MeetingAskSchema = new Schema<IMeetingAsk>(
  {
    meetingId: { type: Schema.Types.ObjectId, ref: 'Meeting', required: true, index: true },
    sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, maxlength: 200 },
    question: { type: String, required: true, maxlength: 300 },
    via: { type: String, enum: ['text', 'voice'], default: 'text' },
    mode: { type: String, enum: ['ai', 'rules'], required: true },
    intent: { type: String, enum: ['actions', 'summary', 'search'], required: true },
    answer: { type: String, default: '', maxlength: 4000 },
    items: { type: [{ _id: false, text: String, lineId: String, startMs: Number, speaker: String, owner: String, due: String }], default: [] },
    past: { type: [{ _id: false, meetingId: String, meeting: String, lineId: String, startMs: Number, speaker: String, text: String }], default: [] },
    sharedAt: { type: Date },
  },
  { timestamps: true },
);

MeetingAskSchema.index({ meetingId: 1, userId: 1, createdAt: -1 });
MeetingAskSchema.index({ createdAt: 1 }, { expireAfterSeconds: ASK_KEEP_DAYS * 86400 });

export default mongoose.model<IMeetingAsk>('MeetingAsk', MeetingAskSchema);
