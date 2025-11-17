import mongoose, { Schema, Document } from 'mongoose';

/**
 * WaveformChunk Model
 *
 * Stores individual waveform chunks uploaded during recording.
 * These chunks are concatenated when recording ends to create the full waveform.
 *
 * Benefits over post-processing:
 * - Real-time generation (zero delay)
 * - Distributed processing (client-side)
 * - Lower server costs (no FFmpeg)
 * - Better scalability
 */

export interface IWaveformChunk extends Document {
  // Link to recording
  recordingId?: mongoose.Types.ObjectId; // Optional - will be set when Recording is created
  tempRecordingId?: string; // Frontend's temporary recording ID (rec_timestamp_random) - for correlation

  // Link to track (PRIMARY matching key)
  trackId?: mongoose.Types.ObjectId; // Track ID - set after track is created during finalization

  // Temporary matching keys (used before trackId is available)
  sourceId: string; // 'audio-1', 'camera-1', 'screen-1', etc. - UNIQUE identifier for source (matches Chunk/Track)
  participantId?: mongoose.Types.ObjectId; // Participant who created this chunk
  sourceType: string; // 'camera', 'screen', 'mic', 'system-audio', 'hdmi', 'browser' (matches Chunk model)
  sourceName: string; // User-friendly name (device label)

  // Chunk metadata
  chunkIndex: number; // Order of chunk (0, 1, 2, ...)
  samples: number[]; // Waveform samples (RMS values)
  timestamp: number; // When chunk was created

  // Timestamps
  createdAt: Date;
  updatedAt: Date;
}

const WaveformChunkSchema = new Schema<IWaveformChunk>(
  {
    recordingId: {
      type: Schema.Types.ObjectId,
      ref: 'Recording',
      required: false, // Optional initially - will be set when Recording is created
      index: true,
    },
    tempRecordingId: {
      type: String,
      required: false,
      index: true, // Index for fast lookup during finalization
    },
    participantId: {
      type: Schema.Types.ObjectId,
      ref: 'Participant',
      required: false,
      index: true, // Index for matching with Track
    },
    trackId: {
      type: Schema.Types.ObjectId,
      ref: 'Track',
      required: false,
      index: true,
    },
    sourceId: {
      type: String,
      required: true,
      index: true, // Index for fast matching with Track
    },
    sourceType: {
      type: String,
      required: true,
      enum: ['camera', 'screen', 'mic', 'system-audio', 'hdmi', 'browser'],
      index: true,
    },
    sourceName: {
      type: String,
      required: true,
    },
    chunkIndex: {
      type: Number,
      required: true,
      index: true,
    },
    samples: {
      type: [Number],
      required: true,
    },
    timestamp: {
      type: Number,
      required: true,
    },
  },
  {
    timestamps: true,
    collection: 'waveformchunks',
  }
);

// Compound indexes for efficient querying
WaveformChunkSchema.index({ trackId: 1, chunkIndex: 1 }); // PRIMARY: Match by trackId
WaveformChunkSchema.index({ recordingId: 1, sourceId: 1, chunkIndex: 1 }); // Match by sourceId (before trackId exists)
WaveformChunkSchema.index({ tempRecordingId: 1, sourceId: 1, chunkIndex: 1 }); // For temp ID lookup

// TTL index: Auto-delete chunks after 7 days (cleanup)
// Chunks are only needed during recording finalization
WaveformChunkSchema.index({ createdAt: 1 }, { expireAfterSeconds: 604800 }); // 7 days

export const WaveformChunk = mongoose.model<IWaveformChunk>('WaveformChunk', WaveformChunkSchema);
