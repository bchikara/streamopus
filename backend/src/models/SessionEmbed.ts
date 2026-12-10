import mongoose, { Document, Schema } from 'mongoose';
import { randomBytes } from 'crypto';
import type { EmbedAccess } from '../utils/embedRules';

/**
 * The embeddable player of one webinar session (stream-embed-player-chat):
 * its public id (/embed/<embedId>), whether it is on, who may watch from it
 * (utils/embedRules.ts) and which sites may frame it (CSP sources; empty =
 * any site). One per session; deleted with the session's webinar and with the
 * host's account (services/growth/privacy.ts).
 */
export interface ISessionEmbed extends Document {
  sessionId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  embedId: string;
  enabled: boolean;
  access: EmbedAccess;
  domains: string[];
  createdAt: Date;
  updatedAt: Date;
}

const SessionEmbedSchema = new Schema<ISessionEmbed>({
  sessionId: { type: Schema.Types.ObjectId, ref: 'Session', required: true, unique: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  embedId: { type: String, required: true, unique: true, default: () => randomBytes(12).toString('base64url') },
  enabled: { type: Boolean, default: true },
  access: { type: String, enum: ['registration', 'public'], default: 'registration' },
  domains: { type: [String], default: [] },
}, { timestamps: true });

export default mongoose.model<ISessionEmbed>('SessionEmbed', SessionEmbedSchema);
