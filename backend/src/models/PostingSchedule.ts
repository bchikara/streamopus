import mongoose, { Document, Schema } from 'mongoose';

/**
 * A workspace's queue posting times ("Tue/Thu 9:00" in its time zone), used
 * by "Add to queue" in the composer (services/social/postingSchedule.ts,
 * services/social/slots.ts). One per workspace; holds no post content.
 * `userId` is who last changed it. Deleted with the workspace, or with the
 * account of the person who last changed it.
 */

export interface IPostingSchedule extends Document {
  workspaceId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  /** IANA zone the times are in ("Europe/Berlin"). */
  timeZone: string;
  slots: Array<{ day: number; minute: number }>;
  createdAt: Date;
  updatedAt: Date;
}

const PostingScheduleSchema = new Schema<IPostingSchedule>(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, unique: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    timeZone: { type: String, required: true },
    slots: { type: [new Schema({ day: { type: Number, min: 0, max: 6, required: true }, minute: { type: Number, min: 0, max: 1439, required: true } }, { _id: false })], default: [] },
  },
  { timestamps: true },
);

export const PostingSchedule = mongoose.model<IPostingSchedule>('PostingSchedule', PostingScheduleSchema);
