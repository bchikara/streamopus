import mongoose, { Schema } from 'mongoose';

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
export interface ITrashed {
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
  // The purge sweep's query: only rows in the Trash are in this index.
  schema.index({ deletedAt: 1 }, { partialFilterExpression: { deletedAt: { $type: 'date' } } });
}
