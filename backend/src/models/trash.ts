import mongoose, { Schema } from 'mongoose';
import { withTakedown, type ITakedown } from './takedown';

/**
 * Trash fields shared by everything that can be put in the Trash: takes
 * (Recording), edits (Edit) and podcast episodes (PodcastEpisode). Rules in
 * utils/trashRules.ts, the moves in services/trash/.
 *
 * `deletedAt` set: in the Trash, hidden from every list, kept with its files
 * until TRASH_DAYS after, then purged by the trash queue. `trashedWith` is the
 * take whose delete put this item in the Trash alongside it (an edit of a take),
 * so restoring that take brings it back too.
 */
export interface ITrashed extends ITakedown {
  deletedAt?: Date | null;
  deletedBy?: mongoose.Types.ObjectId;
  trashedWith?: mongoose.Types.ObjectId;
}

/** Adds the trash fields and the purge index to a schema before its model is made. */
export function withTrash<T>(typed: Schema<T>): void {
  const schema = typed as unknown as Schema;
  schema.add({
    deletedAt: { type: Date, default: null },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    trashedWith: { type: Schema.Types.ObjectId },
  });
  // Everything that can go in the Trash can also be taken down by staff (models/takedown.ts).
  withTakedown(typed);
  // The purge sweep's query: only rows in the Trash are in this index.
  schema.index({ deletedAt: 1 }, { partialFilterExpression: { deletedAt: { $type: 'date' } } });
}
