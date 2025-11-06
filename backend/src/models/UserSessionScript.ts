import mongoose, { Document, Schema } from 'mongoose';

export interface IUserSessionScript extends Document {
  userId: mongoose.Types.ObjectId;
  sessionId: mongoose.Types.ObjectId;
  script: string;
  createdAt: Date;
  updatedAt: Date;
}

const UserSessionScriptSchema = new Schema<IUserSessionScript>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    sessionId: {
      type: Schema.Types.ObjectId,
      ref: 'Session',
      required: true,
      index: true,
    },
    script: {
      type: String,
      default: '',
    },
  },
  {
    timestamps: true,
  }
);

// Compound index to ensure one script per user per session
UserSessionScriptSchema.index({ userId: 1, sessionId: 1 }, { unique: true });

export default mongoose.model<IUserSessionScript>('UserSessionScript', UserSessionScriptSchema);
