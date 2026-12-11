import mongoose, { Document, Schema } from 'mongoose';

/**
 * One entry of the in-app "What's new" panel, written by Cue staff in the
 * admin console (audited, services/whatsNew/entries.ts). Plain text only
 * (no Markdown, no HTML: drawn as text) and at most one link, which is a
 * path inside Cue or an https address. Removing an entry hides it from
 * everyone (`removedAt`); the row goes a year later (TTL on `purgeAt`).
 */

export const WHATS_NEW_LIMITS = { title: 80, body: 400, link: 300 } as const;

export interface IWhatsNew extends Document {
  title: string;
  body: string;
  link?: string | null;
  createdBy: mongoose.Types.ObjectId;
  publishedAt: Date;
  removedAt?: Date | null;
  /** Set when removed: the TTL clock. */
  purgeAt?: Date | null;
}

const WhatsNewSchema = new Schema<IWhatsNew>({
  title: { type: String, required: true, maxlength: WHATS_NEW_LIMITS.title },
  body: { type: String, required: true, maxlength: WHATS_NEW_LIMITS.body },
  link: { type: String, default: null, maxlength: WHATS_NEW_LIMITS.link },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  publishedAt: { type: Date, default: Date.now },
  removedAt: { type: Date, default: null },
  purgeAt: { type: Date, default: null },
}, { versionKey: false });

WhatsNewSchema.index({ removedAt: 1, publishedAt: -1 });
WhatsNewSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 365 * 86_400 });

export const WhatsNew = mongoose.model<IWhatsNew>('WhatsNew', WhatsNewSchema, 'whatsnewentries');
