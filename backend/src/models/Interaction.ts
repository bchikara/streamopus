import mongoose, { Document, Schema } from 'mongoose';

/**
 * A session's polls and Q&A, saved from the live studio store (Redis,
 * services/interactStore.ts) when the session ends and a few seconds after
 * each change, so the host can export them after the show and a later
 * session restart picks them up again. One document per session. `state` is
 * utils/interactState.ts InteractState (validated on the way in by the
 * reducer, so it is stored as is). Deleted with the session and the account.
 */
export interface IInteraction extends Document {
  sessionId: mongoose.Types.ObjectId;
  state: unknown;
  savedAt: Date;
}

const InteractionSchema = new Schema<IInteraction>({
  sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true, unique: true },
  state: { type: Schema.Types.Mixed, required: true },
  savedAt: { type: Date, required: true },
});

export default mongoose.model<IInteraction>('Interaction', InteractionSchema);
