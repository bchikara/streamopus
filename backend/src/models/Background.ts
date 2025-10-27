import mongoose, { Document, Schema } from 'mongoose';

export interface IBackground extends Document {
  userId: mongoose.Types.ObjectId;
  url: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
}

const backgroundSchema = new Schema<IBackground>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    url: {
      type: String,
      required: true,
    },
    name: {
      type: String,
      required: true,
    },
  },
  {
    timestamps: true,
  }
);

// Index for efficient querying by user
backgroundSchema.index({ userId: 1, createdAt: -1 });

const Background = mongoose.model<IBackground>('Background', backgroundSchema);

export default Background;
