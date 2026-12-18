import mongoose, { Document, Schema } from 'mongoose';

export interface IChatMessage extends Document {
  sessionId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId | string;
  userName: string;
  message: string;
  /** 'system': the room's own line ("Sam started recording", services/recordingAnnounce.ts), never from a person. */
  type: 'text' | 'emoji' | 'sticker' | 'link' | 'system';
  timestamp: Date;

  // Link preview data
  linkPreview?: {
    url: string;
    title?: string;
    description?: string;
    image?: string;
    siteName?: string;
  };

  // For animated emojis/stickers
  emojiUrl?: string;
  stickerUrl?: string;

  // Message status
  isEdited: boolean;
  editedAt?: Date;
  isDeleted: boolean;
  deletedAt?: Date;

  // Reactions (future feature)
  reactions?: Array<{
    userId: mongoose.Types.ObjectId;
    emoji: string;
  }>;

  // Read receipts (future feature)
  readBy?: Array<{
    userId: mongoose.Types.ObjectId;
    readAt: Date;
  }>;
}

const ChatMessageSchema = new Schema<IChatMessage>(
  {
    sessionId: {
      type: Schema.Types.ObjectId,
      ref: 'Session',
      required: true,
      index: true, // Index for faster queries
    },
    userId: {
      type: Schema.Types.Mixed, // Can be ObjectId or string for guests
      required: true,
    },
    userName: {
      type: String,
      required: true,
    },
    message: {
      type: String,
      required: true,
      maxlength: 5000, // Prevent extremely long messages
    },
    type: {
      type: String,
      enum: ['text', 'emoji', 'sticker', 'link', 'system'],
      default: 'text',
    },
    timestamp: {
      type: Date,
      default: Date.now,
      index: -1, // Index in descending order for pagination
    },
    linkPreview: {
      url: String,
      title: String,
      description: String,
      image: String,
      siteName: String,
    },
    emojiUrl: String,
    stickerUrl: String,
    isEdited: {
      type: Boolean,
      default: false,
    },
    editedAt: Date,
    isDeleted: {
      type: Boolean,
      default: false,
    },
    deletedAt: Date,
    reactions: [
      {
        userId: {
          type: Schema.Types.ObjectId,
          ref: 'User',
        },
        emoji: String,
      },
    ],
    readBy: [
      {
        userId: {
          type: Schema.Types.ObjectId,
          ref: 'User',
        },
        readAt: {
          type: Date,
          default: Date.now,
        },
      },
    ],
  },
  {
    timestamps: true, // Adds createdAt and updatedAt automatically
  }
);

// Compound index for efficient pagination queries
ChatMessageSchema.index({ sessionId: 1, timestamp: -1 });

// Index for deleted messages (to exclude them from queries)
ChatMessageSchema.index({ sessionId: 1, isDeleted: 1, timestamp: -1 });

export default mongoose.model<IChatMessage>('ChatMessage', ChatMessageSchema);
