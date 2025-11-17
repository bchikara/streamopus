import mongoose, { Document, Schema } from 'mongoose';

export interface IParticipant extends Document {
  sessionId: mongoose.Types.ObjectId;
  userId?: mongoose.Types.ObjectId; // Optional for guests

  // Identity
  name: string;
  email?: string;
  role: 'host' | 'producer' | 'guest';

  // State
  status: 'waiting_room' | 'connected' | 'disconnected' | 'left';
  socketId?: string; // Current socket connection

  // Stream info
  streamKey?: string;
  rtmpUrl?: string;
  hlsUrl?: string;

  // Media state
  isCameraOn: boolean;
  isMicOn: boolean;
  isScreenSharing: boolean;
  isHandRaised: boolean;

  // Additional sources (external cameras, audio devices, etc.)
  additionalSources?: Array<{
    sourceId: string;
    sourceName: string;
    sourceType: 'video' | 'audio';
  }>;

  // Audio sources with individual mixing settings
  // Each audio source (camera, screen, HDMI, media) has its own volume/mute settings
  // sourceId format: 'userId-sourceType' or 'userId-sourceType-index' for multiple of same type
  audioSources?: Array<{
    sourceId: string; // e.g., 'user123-camera', 'user123-screen', 'user123-hdmi-1'
    sourceType: 'camera' | 'screen' | 'hdmi' | 'media' | 'system-audio' | 'browser';
    sourceName: string; // Display name for UI
    volume: number; // 0-100
    muted: boolean;
    createdAt: Date;
  }>;

  // Legacy: Keep for backward compatibility, will be deprecated
  audioMixingSettings?: {
    volume: number; // 0-100
    muted: boolean;
  };

  // Metadata
  joinedAt: Date;
  leftAt?: Date;
  approvedAt?: Date; // When approved from waiting room
  connectionQuality: 'excellent' | 'good' | 'poor' | 'disconnected';

  // Device info (for debugging)
  deviceInfo?: {
    cameraId?: string;
    micId?: string;
    browser?: string;
    os?: string;
    userAgent?: string;
  };

  // Permissions (what host allows)
  permissions: {
    canShareScreen: boolean;
    canChat: boolean;
    canUnmuteSelf: boolean;
    canEnableVideo: boolean;
  };

  createdAt: Date;
  updatedAt: Date;
}

const ParticipantSchema = new Schema<IParticipant>(
  {
    sessionId: {
      type: Schema.Types.ObjectId,
      ref: 'Session',
      required: true,
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
    },
    role: {
      type: String,
      enum: ['host', 'producer', 'guest'],
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['waiting_room', 'connected', 'disconnected', 'left'],
      default: 'waiting_room',
      index: true,
    },
    socketId: {
      type: String,
      index: true,
    },
    streamKey: {
      type: String,
    },
    rtmpUrl: {
      type: String,
    },
    hlsUrl: {
      type: String,
    },
    isCameraOn: {
      type: Boolean,
      default: true,
    },
    isMicOn: {
      type: Boolean,
      default: true,
    },
    isScreenSharing: {
      type: Boolean,
      default: false,
    },
    isHandRaised: {
      type: Boolean,
      default: false,
    },
    additionalSources: [{
      sourceId: {
        type: String,
        required: true,
      },
      sourceName: {
        type: String,
        required: true,
      },
      sourceType: {
        type: String,
        enum: ['video', 'audio'],
        required: true,
      },
    }],
    audioSources: [{
      sourceId: {
        type: String,
        required: true,
      },
      sourceType: {
        type: String,
        enum: ['camera', 'screen', 'hdmi', 'media', 'system-audio', 'browser'],
        required: true,
      },
      sourceName: {
        type: String,
        required: true,
      },
      volume: {
        type: Number,
        default: 100,
        min: 0,
        max: 100,
        required: true,
      },
      muted: {
        type: Boolean,
        default: false,
        required: true,
      },
      createdAt: {
        type: Date,
        default: Date.now,
      },
    }],
    audioMixingSettings: {
      volume: {
        type: Number,
        default: 100,
        min: 0,
        max: 100,
      },
      muted: {
        type: Boolean,
        default: false,
      },
    },
    joinedAt: {
      type: Date,
      default: Date.now,
    },
    leftAt: {
      type: Date,
    },
    approvedAt: {
      type: Date,
    },
    connectionQuality: {
      type: String,
      enum: ['excellent', 'good', 'poor', 'disconnected'],
      default: 'good',
    },
    deviceInfo: {
      cameraId: String,
      micId: String,
      browser: String,
      os: String,
      userAgent: String,
    },
    permissions: {
      canShareScreen: {
        type: Boolean,
        default: true,
      },
      canChat: {
        type: Boolean,
        default: true,
      },
      canUnmuteSelf: {
        type: Boolean,
        default: true,
      },
      canEnableVideo: {
        type: Boolean,
        default: true,
      },
    },
  },
  {
    timestamps: true,
  }
);

// Indexes
ParticipantSchema.index({ sessionId: 1, status: 1 });
ParticipantSchema.index({ sessionId: 1, userId: 1 });
ParticipantSchema.index({ socketId: 1 });

// Methods
ParticipantSchema.methods.canRejoin = function (): boolean {
  // Can rejoin if not permanently left
  return this.status !== 'left';
};

ParticipantSchema.methods.updateStatus = function (status: IParticipant['status']) {
  this.status = status;

  if (status === 'left') {
    this.leftAt = new Date();
    this.socketId = undefined;
    this.streamKey = undefined;
  }

  return this.save();
};

export default mongoose.model<IParticipant>('Participant', ParticipantSchema);
