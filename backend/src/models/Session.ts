import mongoose, { Document, Schema } from 'mongoose';

export interface ISession extends Document {
  userId: mongoose.Types.ObjectId;
  projectId?: mongoose.Types.ObjectId;
  name: string;
  date: Date;
  startTime: string;
  endTime: string;
  timezone: string;
  description?: string;
  invitees: Array<{
    email: string;
    role: 'guest' | 'audience' | 'producer';
  }>;
  preRecordedContent: boolean;
  audienceRegistration: boolean;
  liveStreamDestinations: boolean;
  status: 'scheduled' | 'live' | 'completed' | 'cancelled';
  createdAt: Date;
  updatedAt: Date;
}

const SessionSchema = new Schema<ISession>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    projectId: {
      type: Schema.Types.ObjectId,
      ref: 'Project',
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    date: {
      type: Date,
      required: true,
    },
    startTime: {
      type: String,
      required: true,
    },
    endTime: {
      type: String,
      required: true,
    },
    timezone: {
      type: String,
      required: true,
      default: 'America/New_York',
    },
    description: {
      type: String,
      trim: true,
    },
    invitees: [
      {
        email: {
          type: String,
          required: true,
        },
        role: {
          type: String,
          enum: ['guest', 'audience', 'producer'],
          required: true,
        },
      },
    ],
    preRecordedContent: {
      type: Boolean,
      default: false,
    },
    audienceRegistration: {
      type: Boolean,
      default: false,
    },
    liveStreamDestinations: {
      type: Boolean,
      default: false,
    },
    status: {
      type: String,
      enum: ['scheduled', 'live', 'completed', 'cancelled'],
      default: 'scheduled',
    },
  },
  {
    timestamps: true,
  }
);

// Index for querying user sessions
SessionSchema.index({ userId: 1, createdAt: -1 });
SessionSchema.index({ userId: 1, status: 1 });

export default mongoose.model<ISession>('Session', SessionSchema);
