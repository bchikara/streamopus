import { gql } from 'graphql-tag';

export const chunkTypeDefs = gql`
  type Chunk {
    id: ID!
    recordingId: ID!
    sessionId: ID
    participantId: ID!
    sourceId: String!
    s3Bucket: String!
    s3Key: String!
    size: Int!
    checksum: String
    chunkIndex: Int!
    timestamp: Float!
    duration: Int!
    sourceStartOffset: Int  # When this source started relative to recording start (ms)
    sessionStartTime: Float  # When the session started (absolute timestamp in ms)
    chunkStartTime: Float  # When this chunk started (absolute timestamp in ms)
    participantJoinTime: Float  # When this participant joined the session (absolute timestamp in ms)
    sessionOffset: Int  # Milliseconds from session start to chunk start
    participantOffset: Int  # Milliseconds from participant join to chunk start
    sourceType: String!
    streamType: String!
    uploadStatus: String!
    uploadedAt: String
    uploadRetryCount: Int!
    uploadError: String
    isValid: Boolean!
    validationError: String
    validatedAt: String
    processedAt: String
    trackId: ID
    retentionPolicy: String!
    scheduledDeletionAt: String
    deletedAt: String
    createdAt: String!
    updatedAt: String!
  }

  input CreateChunkInput {
    chunkId: String!
    recordingId: ID # Optional - will be linked later when Recording is created
    tempRecordingId: String # Frontend's temporary recording ID for correlation
    sessionId: ID!
    participantId: ID!
    sourceId: String!
    s3Bucket: String!
    s3Key: String!
    size: Int!
    checksum: String
    chunkIndex: Int!
    timestamp: Float!
    duration: Int!
    sourceStartOffset: Int  # When this source started relative to recording start (ms)
    sessionStartTime: Float  # When the session started (absolute timestamp in ms)
    chunkStartTime: Float  # When this chunk started (absolute timestamp in ms)
    participantJoinTime: Float  # When this participant joined the session (absolute timestamp in ms)
    sessionOffset: Int  # Milliseconds from session start to chunk start
    participantOffset: Int  # Milliseconds from participant join to chunk start
    sourceType: String!
    streamType: String!
    uploadStatus: String!
  }

  type ChunkPayload {
    success: Boolean!
    message: String!
    chunk: Chunk
  }

  type Query {
    chunk(id: ID!): Chunk
    chunksByRecording(recordingId: ID!): [Chunk!]!
    chunksBySource(recordingId: ID!, sourceId: String!): [Chunk!]!
    unprocessedChunks: [Chunk!]!
    chunksForCleanup: [Chunk!]!
  }

  type Mutation {
    createChunk(input: CreateChunkInput!): ChunkPayload!
    markChunkAsProcessed(chunkId: ID!, trackId: ID!): ChunkPayload!
    deleteChunk(chunkId: ID!): ChunkPayload!
  }
`;
