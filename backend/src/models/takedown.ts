import mongoose, { Schema } from 'mongoose';

/**
 * The takedown mark staff put on content after a report or a DMCA notice
 * (services/trust/takedown.ts): takes (Recording), edits (Edit), podcast
 * episodes and webinars. Unlike the Trash it is not the owner's to undo: the
 * item stays in the owner's Library, and every public surface treats it like
 * an item in the Trash (review links suspended and answered 410, replay and
 * watch page 410, out of the podcast feed). Only staff restore it, directly
 * or after a DMCA counter-notice's waiting period.
 */
export interface ITakedown {
  takedown?: {
    at?: Date | null;
    by?: mongoose.Types.ObjectId;
    reportId?: mongoose.Types.ObjectId;
    dmcaId?: mongoose.Types.ObjectId;
    reason?: string;
  } | null;
}

/** Adds the takedown mark to a schema before its model is made. */
export function withTakedown<T>(typed: Schema<T>): void {
  const schema = typed as unknown as Schema;
  schema.add({
    takedown: {
      at: { type: Date, default: undefined },
      by: { type: Schema.Types.ObjectId, ref: 'User' },
      reportId: { type: Schema.Types.ObjectId },
      dmcaId: { type: Schema.Types.ObjectId },
      reason: { type: String, maxlength: 40 },
    },
  });
}

/** Filter for rows that are not taken down (null matches a missing field, so older rows count as up). */
export const NOT_TAKEN_DOWN = { 'takedown.at': null } as const;
/** Filter for rows that are taken down. */
export const TAKEN_DOWN = { 'takedown.at': { $type: 'date' } } as const;
