import mongoose, { Document, Schema } from 'mongoose';

/**
 * One viewer message from the combined stream chat (YouTube, Twitch,
 * Facebook, watch page) that arrived while a take was recording, saved with
 * that take: `takeId` is the take's client id (Recording.tempRecordingId) and
 * `takeMs` its place on the take's own clock, pauses cut out
 * (services/streamChat/persist.ts). Only what the crew saw is kept: the
 * shown name, the cleaned text, badges, the highlight and what the crew did
 * (hidden, removed on the platform). No platform user id, message id, email
 * or picture. Deleted with the take, the session, the host's account, by
 * "Delete chat" on the take, and STREAM_CHAT_KEEP_DAYS after it was written.
 */
export interface IStreamChatMessage extends Document {
  sessionId: mongoose.Types.ObjectId;
  /** The session's host, so account export and deletion find these rows. */
  userId: mongoose.Types.ObjectId;
  takeId: string;
  takeMs: number;
  /** The hub's id for the message (what the crew's actions name). */
  mid: string;
  platform: string;
  author: string;
  text: string;
  badges: string[];
  highlight?: { kind: string; label: string; amount?: number; currency?: string };
  at: Date;
  hidden: boolean;
  removed?: string;
  purgeAt?: Date;
  createdAt: Date;
}

const StreamChatMessageSchema = new Schema<IStreamChatMessage>({
  sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  takeId: { type: String, required: true, maxlength: 80 },
  takeMs: { type: Number, required: true, min: 0 },
  mid: { type: String, required: true, maxlength: 32 },
  platform: { type: String, required: true, maxlength: 16 },
  author: { type: String, required: true, maxlength: 60 },
  text: { type: String, required: true, maxlength: 400 },
  badges: { type: [String], default: [] },
  highlight: { type: new Schema({ kind: String, label: String, amount: Number, currency: String }, { _id: false }), default: undefined },
  at: { type: Date, required: true },
  hidden: { type: Boolean, default: false },
  removed: { type: String, enum: ['deleted', 'timeout', 'ban'], default: undefined },
  purgeAt: { type: Date, default: undefined },
}, { timestamps: { createdAt: true, updatedAt: false } });

StreamChatMessageSchema.index({ sessionId: 1, takeId: 1, takeMs: 1 });
// A message is saved once even if two writes race (a retried batch).
StreamChatMessageSchema.index({ sessionId: 1, mid: 1 }, { unique: true });
StreamChatMessageSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const StreamChatMessage = mongoose.model<IStreamChatMessage>('StreamChatMessage', StreamChatMessageSchema);
