export const uploadTypeDefs = `#graphql
  scalar Upload

  type UploadResult {
    id: ID!
    filename: String!
    originalName: String!
    url: String!
    path: String!
    size: Int!
    type: String!
    mimeType: String!
    createdAt: String!
  }

  # Multipart Upload Types
  type MultipartUpload {
    id: ID!
    uploadId: String!
    key: String!
    bucket: String!
    fileName: String!
    fileSize: Int!
    fileType: String!
    mimeType: String!
    totalParts: Int!
    completedParts: Int!
    status: String!
    progress: Float!
    uploadedSize: Int!
    error: String
    createdAt: String!
    updatedAt: String!
    completedAt: String
  }

  input InitiateMultipartUploadInput {
    projectId: ID!
    sessionId: ID
    recordingClientId: String
    # Studio take segments only: which stream, its position in the take, and its
    # start offset (ms). Set together or not at all.
    streamType: String
    segmentIndex: Int
    segmentStartMs: Int
    fileName: String!
    fileSize: Int!
    fileType: String! # 'video', 'audio', or 'image'
    mimeType: String!
    totalParts: Int!
  }

  type InitiateMultipartUploadResult {
    success: Boolean!
    message: String!
    uploadId: String
    key: String
    mongoId: String
    totalParts: Int
  }

  type PresignedUrlResult {
    success: Boolean!
    message: String
    url: String
    partNumber: Int
    expiresIn: Int
  }

  input CompletePartInput {
    uploadId: String!
    partNumber: Int!
    ETag: String!
    size: Int!
  }

  type CompletePartResult {
    success: Boolean!
    message: String!
    partNumber: Int
    completedParts: Int
    totalParts: Int
    progress: Float
    uploadedSize: Int
    fileSize: Int
  }

  type FinalizeUploadResult {
    success: Boolean!
    message: String!
    key: String
    bucket: String
    url: String
    fileName: String
    fileSize: Int
    fileType: String
    recordingId: ID
  }

  type UploadStatusResult {
    success: Boolean!
    status: String
    progress: Float
    completedParts: Int
    totalParts: Int
    uploadedSize: Int
    fileSize: Int
    fileName: String
    error: String
  }

  type GenericResult {
    success: Boolean!
    message: String!
  }

  extend type Query {
    multipartUploadStatus(uploadId: String!): UploadStatusResult!
    myUploads(status: String): [MultipartUpload!]!
  }

  extend type Mutation {
    uploadMediaFile(file: Upload!, projectId: ID, name: String): UploadResult!
    uploadVideoFile(file: Upload!, projectId: ID, name: String): UploadResult!
    uploadAudioFile(file: Upload!, projectId: ID, name: String): UploadResult!
    uploadImageFile(file: Upload!, projectId: ID, name: String): UploadResult!
    uploadMediaFiles(files: [Upload!]!, projectId: ID): [UploadResult!]!

    # Multipart Upload Mutations
    initiateMultipartUpload(input: InitiateMultipartUploadInput!): InitiateMultipartUploadResult!
    getPresignedUploadUrl(uploadId: String!, partNumber: Int!): PresignedUrlResult!
    completePart(input: CompletePartInput!): CompletePartResult!
    finalizeMultipartUpload(uploadId: String!): FinalizeUploadResult!
    abortMultipartUpload(uploadId: String!): GenericResult!

    # Manual track processing (user-triggered)
    generateTrackTranscript(trackId: ID!): GenericResult!
  }
`;
