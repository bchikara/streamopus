import mongoose, { Document, Schema } from 'mongoose';

/**
 * A session's whiteboard pages, saved from the live studio store (Redis,
 * services/whiteboardStore.ts) when the session ends and shortly after
 * changes, so the Library can show them (view only, PNG and PDF download).
 * One document per session; `pages` is utils/whiteboardDoc.ts Page[] (every
 * item cleaned on the way in, so stored as is). Deleted with the session and
 * the account.
 */
export interface IWhiteboard extends Document {
  sessionId: mongoose.Types.ObjectId;
  pages: unknown[];
  savedAt: Date;
}

const WhiteboardSchema = new Schema<IWhiteboard>({
  sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true, unique: true },
  pages: { type: [Schema.Types.Mixed], default: [] },
  savedAt: { type: Date, required: true },
});

export default mongoose.model<IWhiteboard>('Whiteboard', WhiteboardSchema);
