import mongoose, { Document, Schema } from 'mongoose';

/**
 * Small per-person settings that follow the account across devices, kept
 * out of the User row (one row per person, made on first write):
 * - `shortcuts`: the person's key bindings for the editor and the studio
 *   (services/shortcuts/, checked by utils/shortcutPrefs.ts), the same shape
 *   the frontend keymap stores (lib/edit/keymap.ts KeyPrefs);
 * - `whatsNewSeenAt` / `whatsNewDismissed`: when the person last opened
 *   What's new (entries after it are unread) and the entries they closed.
 * - `autoResultsOff`: automatic transcript and clips after an upload or a
 *   finished take turned off (services/tools/autoResults.ts); unset = on.
 * Deleted with the account (services/accountDeletion.ts).
 */

export interface IUserPrefs extends Document {
  userId: mongoose.Types.ObjectId;
  shortcuts?: { editor?: unknown; studio?: unknown };
  whatsNewSeenAt?: Date | null;
  whatsNewDismissed: mongoose.Types.ObjectId[];
  autoResultsOff?: boolean;
  updatedAt: Date;
}

const UserPrefsSchema = new Schema<IUserPrefs>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  shortcuts: { type: Schema.Types.Mixed, default: undefined },
  whatsNewSeenAt: { type: Date, default: null },
  whatsNewDismissed: { type: [Schema.Types.ObjectId], default: [] },
  autoResultsOff: { type: Boolean, default: undefined },
}, { timestamps: { createdAt: false, updatedAt: true }, minimize: false });

export const UserPrefs = mongoose.model<IUserPrefs>('UserPrefs', UserPrefsSchema);
