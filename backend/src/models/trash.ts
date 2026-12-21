import mongoose, { Schema, type Query, type Aggregate } from 'mongoose';
import { withTakedown, type ITakedown } from './takedown';

/**
 * Trash fields shared by everything that can be put in the Trash: takes
 * (Recording), edits (Edit) and podcast episodes (PodcastEpisode), and
 * (agent-soft-delete) shows (Project), sessions, posts not yet out, meetings
 * and meeting memory. Rules in utils/trashRules.ts, the moves in services/trash/.
 *
 * `deletedAt` set: in the Trash, hidden from every list, kept with its files
 * until TRASH_DAYS after, then purged by the trash queue. `trashedWith` is the
 * item whose delete put this one in the Trash alongside it (an edit of a take,
 * the memory from a meeting), so restoring that item brings it back too.
 */
export interface ITrashed extends ITakedown {
  deletedAt?: Date | null;
  deletedBy?: mongoose.Types.ObjectId;
  trashedWith?: mongoose.Types.ObjectId;
}

/** The trash fields alone, for the models without staff takedown. */
export interface ISoftDeleted {
  deletedAt?: Date | null;
  deletedBy?: mongoose.Types.ObjectId;
  trashedWith?: mongoose.Types.ObjectId;
}

function addTrashFields(schema: Schema): void {
  schema.add({
    deletedAt: { type: Date, default: null },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    trashedWith: { type: Schema.Types.ObjectId },
  });
  // The purge sweep's query: only rows in the Trash are in this index.
  schema.index({ deletedAt: 1 }, { partialFilterExpression: { deletedAt: { $type: 'date' } } });
}

/** Adds the trash fields and the purge index to a schema before its model is made. */
export function withTrash<T>(typed: Schema<T>): void {
  const schema = typed as unknown as Schema;
  addTrashFields(schema);
  // Everything that can go in the Trash can also be taken down by staff (models/takedown.ts).
  withTakedown(typed);
}

/** Reads the soft-delete filter applies to; writes and deletes are left alone, so purges and account deletion reach every row. */
const READS = ['find', 'findOne', 'countDocuments', 'distinct', 'findOneAndUpdate'];

/** Query option to read a soft-deleted model with the rows in the Trash: `.setOptions(WITH_TRASHED)`. */
export const WITH_TRASHED = { withTrashed: true } as const;

const names = (o: unknown): boolean => Boolean(o) && Object.prototype.hasOwnProperty.call(o, 'deletedAt');

/**
 * Soft delete for the models added to the Trash later (shows, sessions,
 * posts, meetings, memory): besides the trash fields, every read hides rows
 * in the Trash unless the filter names `deletedAt` itself (the Trash, the
 * purge) or the query is marked WITH_TRASHED (account deletion). Hiding in
 * one place, the way Linear and Drive treat a trashed item as gone from every
 * view, is what makes "hidden everywhere" hold across the many queries these
 * models have: lists, links, reminder ticks and job workers all stop seeing
 * the item, so its scheduled work pauses by itself and resumes on restore.
 */
export function withSoftDelete<T>(typed: Schema<T>): void {
  const schema = typed as unknown as Schema;
  addTrashFields(schema);
  schema.pre(READS as unknown as 'find', function hideTrashed(this: Query<unknown, unknown>) {
    if ((this.getOptions() as { withTrashed?: boolean }).withTrashed) return;
    if (names(this.getFilter())) return;
    this.where({ deletedAt: null });
  });
  schema.pre('aggregate', function hideTrashedRows(this: Aggregate<unknown>) {
    if ((this.options as { withTrashed?: boolean }).withTrashed) return;
    const first = this.pipeline()[0] as { $match?: unknown; $geoNear?: unknown; $search?: unknown } | undefined;
    if (first?.$geoNear || first?.$search || names(first?.$match)) return;
    this.pipeline().unshift({ $match: { deletedAt: null } });
  });
}
