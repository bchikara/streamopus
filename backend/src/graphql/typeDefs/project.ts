import { gql } from 'graphql-tag';

export const projectTypeDefs = gql`
  enum TrackType {
    audio
    video
  }

  enum TrackStatus {
    processing
    ready
    error
  }

  enum RecordingStatus {
    processing
    ready
    error
  }

  enum ExportFormat {
    mp4
    mov
    mp3
    wav
  }

  enum ExportStatus {
    pending
    processing
    completed
    error
  }

  enum SortBy {
    lastViewed
    lastCreated
    az
    za
  }

  enum TranscriptStatus {
    pending
    queued
    processing
    completed
    error
  }

  type TranscriptWord {
    start: Float!
    end: Float!
    text: String!
    confidence: Float
  }

  type Transcript {
    language: String!
    words: [TranscriptWord!]!
    fullText: String!
    duration: Float!
    generatedAt: String!
  }

  type Translation {
    language: String!
    fullText: String!
    generatedAt: String!
    audioTrackId: String
  }

  type Track {
    id: ID!
    name: String!
    type: TrackType!
    url: String!
    duration: Float!
    speakerName: String
    waveformData: [Float!]
    status: TrackStatus!
    hidden: Boolean
    targetLanguage: String
    voiceId: String
  }

  type Recording {
    id: ID!
    projectId: ID!
    name: String!
    duration: Float!
    thumbnail: String
    videoUrl: String
    tracks: [Track!]!
    transcriptId: ID
    transcript: Transcript
    transcriptStatus: TranscriptStatus
    status: RecordingStatus!
    createdAt: String!
    updatedAt: String!
  }

  type Edit {
    id: ID!
    projectId: ID!
    recordingId: ID!
    name: String!
    timeline: String!
    thumbnail: String
    duration: Float!
    createdAt: String!
    updatedAt: String!
  }

  type Export {
    id: ID!
    projectId: ID!
    editId: ID
    recordingId: ID!
    name: String!
    format: ExportFormat!
    resolution: String
    url: String
    status: ExportStatus!
    createdAt: String!
    updatedAt: String!
  }

  type Project {
    id: ID!
    userId: ID!
    name: String!
    description: String
    thumbnail: String
    shareLink: String
    sessionId: ID
    session: Session
    recordings: [Recording!]!
    edits: [Edit!]!
    exports: [Export!]!
    recordingCount: Int!
    editCount: Int!
    exportCount: Int!
    createdAt: String!
    updatedAt: String!
    lastViewedAt: String
  }

  input CreateProjectInput {
    name: String
    description: String
    sessionId: ID
  }

  input UpdateProjectInput {
    name: String
    description: String
    thumbnail: String
  }

  # ✅ PHASE 2: Simplified input - queries Chunk collection instead of passing chunk data
  input CreateStudioRecordingInput {
    sessionId: ID!
    projectId: ID!
    name: String!
    duration: Float!
    participantId: String!
  }

  # ✅ PHASE 3: Queue-based finalization input
  input FinalizeRecordingInput {
    tempRecordingId: String! # Frontend's temporary ID (rec_timestamp_random)
    sessionId: ID!
    projectId: ID!
    participantId: String!
    duration: Float! # milliseconds
    name: String!
    expectedChunkCount: Int # Optional hint from frontend
  }

  type FinalizeRecordingPayload {
    success: Boolean!
    message: String!
    tempRecordingId: String!
  }

  input UploadFileInput {
    projectId: ID!
    name: String
    fileName: String!
    fileUrl: String!
    fileType: String!
    duration: Float!
    speakerCount: Int!
    speakerName: String
  }

  input UpdateRecordingInput {
    name: String
    thumbnail: String
  }

  input CreateEditInput {
    projectId: ID!
    recordingId: ID!
    name: String!
    timeline: String!
    duration: Float!
  }

  input UpdateEditInput {
    name: String
    timeline: String
    duration: Float
    thumbnail: String
  }

  input CreateExportInput {
    projectId: ID!
    recordingId: ID!
    editId: ID
    name: String!
    format: ExportFormat!
    resolution: String
  }

  type ProjectPayload {
    success: Boolean!
    message: String!
    project: Project
  }

  type RecordingPayload {
    success: Boolean!
    message: String!
    recording: Recording
  }

  type EditPayload {
    success: Boolean!
    message: String!
    edit: Edit
  }

  type ExportPayload {
    success: Boolean!
    message: String!
    export: Export
  }

  type TranslationPayload {
    translatedText: String!
  }

  type TranslateAudioPayload {
    success: Boolean!
    message: String!
    recording: Recording
    audioTrackId: String
  }

  input TranslateAudioInput {
    recordingId: ID!
    targetLanguage: String!
    voiceId: String!
  }

  type QueuePosition {
    recordingId: ID
    trackId: ID
    position: Int!
    queueType: String!
  }

  extend type Query {
    projects(sortBy: SortBy): [Project!]!
    project(id: ID!): Project
    projectBySession(sessionId: ID!): Project
    recording(id: ID!): Recording
    edit(id: ID!): Edit
    projectExports(projectId: ID!): [Export!]!
    queuePositions: [QueuePosition!]!
  }

  extend type Mutation {
    createProject(input: CreateProjectInput!): ProjectPayload!
    updateProject(id: ID!, input: UpdateProjectInput!): ProjectPayload!
    deleteProject(id: ID!): ProjectPayload!
    generateShareLink(id: ID!): ProjectPayload!
    removeShareLink(id: ID!): ProjectPayload!

    createStudioRecording(input: CreateStudioRecordingInput!): RecordingPayload!
    finalizeRecording(input: FinalizeRecordingInput!): FinalizeRecordingPayload!
    retryRecordingProcessing(recordingId: ID!): RecordingPayload!
    uploadFile(input: UploadFileInput!): RecordingPayload!
    updateRecording(id: ID!, input: UpdateRecordingInput!): RecordingPayload!
    moveRecording(recordingId: ID!, targetProjectId: ID!): RecordingPayload!
    deleteRecording(id: ID!): RecordingPayload!
    generateTranscript(recordingId: ID!): RecordingPayload!
    translateTranscript(text: String!, targetLanguage: String!): TranslationPayload!
    translateAudioTrack(input: TranslateAudioInput!): TranslateAudioPayload!

    createEdit(input: CreateEditInput!): EditPayload!
    updateEdit(id: ID!, input: UpdateEditInput!): EditPayload!
    deleteEdit(id: ID!): EditPayload!

    createExport(input: CreateExportInput!): ExportPayload!
    deleteExport(id: ID!): ExportPayload!
  }
`;
