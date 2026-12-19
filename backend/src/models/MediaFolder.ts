import mongoose, { Document, Schema } from 'mongoose';

/**
 * A folder (bin) of a show's media bin in the editor (services/mediaBin/). Premiere's bins and Descript's
 * project folders: a name and the takes and files placed in it. Only the placement lives here; the media stays
 * where it is, so removing a folder puts its items back at the show's top level and deletes nothing. An item is
 * in at most one folder of its show (moving it takes it out of the others). Ids of media deleted since are
 * ignored when read.
 */
export interface IMediaFolder extends Document {
  userId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  name: string;
  recordingIds: mongoose.Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}

const MediaFolderSchema = new Schema<IMediaFolder>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    recordingIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Recording' }], default: [] },
  },
  { timestamps: true },
);

MediaFolderSchema.index({ projectId: 1, userId: 1, createdAt: 1 });
MediaFolderSchema.index({ recordingIds: 1 });

export const MediaFolder = mongoose.model<IMediaFolder>('MediaFolder', MediaFolderSchema);
