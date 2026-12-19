import mongoose, { Document, Schema } from 'mongoose';
import { LIVE_TRANSCRIPT_KEEP_DAYS } from '../config/liveInsightLimits';

/**
 * One line of a studio take's live transcript (services/liveTranscript/):
 * what a person on stage said, heard from their own mic while the take
 * recorded, with its place on the take's clock (pauses cut out). Read by the
 * host and producers in the studio (search, jump, highlight). A highlighted
 * line is a Marker (`Marker.lineId`), so it reaches the editor and the
 * Clipper like a mark made with K. The take's real transcript replaces this
 * after the take: rows are deleted LIVE_TRANSCRIPT_KEEP_DAYS after they were
 * written, and with the take, the session and the host's account.
 */
export interface ILiveTranscriptLine extends Document {
  sessionId: mongoose.Types.ObjectId;
  /** The session's host, so account export and deletion find these rows. */
  userId: mongoose.Types.ObjectId;
  /** The take's client id (Recording.tempRecordingId = Session.activeRecordingId). */
  takeId: string;
  /** Short random id the crew's actions name. */
  lineId: string;
  /** Who spoke (always the person whose browser sent the audio). */
  speakerId: string;
  name: string;
  startMs: number;
  endMs: number;
  text: string;
  purgeAt: Date;
  createdAt: Date;
}

const LiveTranscriptLineSchema = new Schema<ILiveTranscriptLine>({
  sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  takeId: { type: String, required: true, maxlength: 80 },
  lineId: { type: String, required: true, maxlength: 24 },
  speakerId: { type: String, required: true, maxlength: 40 },
  name: { type: String, required: true, maxlength: 80 },
  startMs: { type: Number, required: true, min: 0 },
  endMs: { type: Number, required: true, min: 0 },
  text: { type: String, required: true, maxlength: 2000 },
  purgeAt: { type: Date, default: () => new Date(Date.now() + LIVE_TRANSCRIPT_KEEP_DAYS * 86_400_000) },
}, { timestamps: { createdAt: true, updatedAt: false } });

LiveTranscriptLineSchema.index({ sessionId: 1, takeId: 1, startMs: 1 });
LiveTranscriptLineSchema.index({ sessionId: 1, lineId: 1 }, { unique: true });
// Account deletion and export find what a person said in other hosts' sessions.
LiveTranscriptLineSchema.index({ speakerId: 1 });
LiveTranscriptLineSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const LiveTranscriptLine = mongoose.model<ILiveTranscriptLine>('LiveTranscriptLine', LiveTranscriptLineSchema);
