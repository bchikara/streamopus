import { gql } from '@apollo/client';

export const UPLOAD_MEDIA_FILE = gql`
  mutation UploadMediaFile($file: Upload!, $projectId: ID, $name: String) {
    uploadMediaFile(file: $file, projectId: $projectId, name: $name) {
      id
      filename
      originalName
      url
      path
      size
      type
      mimeType
      createdAt
    }
  }
`;

export const UPLOAD_VIDEO_FILE = gql`
  mutation UploadVideoFile($file: Upload!, $projectId: ID, $name: String) {
    uploadVideoFile(file: $file, projectId: $projectId, name: $name) {
      id
      filename
      originalName
      url
      path
      size
      type
      mimeType
      createdAt
    }
  }
`;

export const UPLOAD_AUDIO_FILE = gql`
  mutation UploadAudioFile($file: Upload!, $projectId: ID, $name: String) {
    uploadAudioFile(file: $file, projectId: $projectId, name: $name) {
      id
      filename
      originalName
      url
      path
      size
      type
      mimeType
      createdAt
    }
  }
`;

export const UPLOAD_IMAGE_FILE = gql`
  mutation UploadImageFile($file: Upload!, $projectId: ID, $name: String) {
    uploadImageFile(file: $file, projectId: $projectId, name: $name) {
      id
      filename
      originalName
      url
      path
      size
      type
      mimeType
      createdAt
    }
  }
`;

export const UPLOAD_MEDIA_FILES = gql`
  mutation UploadMediaFiles($files: [Upload!]!, $projectId: ID) {
    uploadMediaFiles(files: $files, projectId: $projectId) {
      id
      filename
      originalName
      url
      path
      size
      type
      mimeType
      createdAt
    }
  }
`;

// Multipart Upload Mutations (for large files)
export const INITIATE_MULTIPART_UPLOAD = gql`
  mutation InitiateMultipartUpload($input: InitiateMultipartUploadInput!) {
    initiateMultipartUpload(input: $input) {
      success
      message
      uploadId
      key
      mongoId
      totalParts
    }
  }
`;

export const GET_PRESIGNED_UPLOAD_URL = gql`
  mutation GetPresignedUploadUrl($uploadId: String!, $partNumber: Int!) {
    getPresignedUploadUrl(uploadId: $uploadId, partNumber: $partNumber) {
      success
      message
      url
      partNumber
      expiresIn
    }
  }
`;

export const COMPLETE_PART = gql`
  mutation CompletePart($input: CompletePartInput!) {
    completePart(input: $input) {
      success
      message
      partNumber
      completedParts
      totalParts
      progress
      uploadedSize
      fileSize
    }
  }
`;

export const FINALIZE_MULTIPART_UPLOAD = gql`
  mutation FinalizeMultipartUpload($uploadId: String!) {
    finalizeMultipartUpload(uploadId: $uploadId) {
      success
      message
      key
      bucket
      url
      fileName
      fileSize
      fileType
      recordingId
    }
  }
`;

export const ABORT_MULTIPART_UPLOAD = gql`
  mutation AbortMultipartUpload($uploadId: String!) {
    abortMultipartUpload(uploadId: $uploadId) {
      success
      message
    }
  }
`;

// Multipart Upload Queries
export const MULTIPART_UPLOAD_STATUS = gql`
  query MultipartUploadStatus($uploadId: String!) {
    multipartUploadStatus(uploadId: $uploadId) {
      success
      status
      progress
      completedParts
      totalParts
      uploadedSize
      fileSize
      fileName
      error
    }
  }
`;

export const MY_UPLOADS = gql`
  query MyUploads($status: String) {
    myUploads(status: $status) {
      id
      uploadId
      key
      bucket
      fileName
      fileSize
      fileType
      mimeType
      totalParts
      completedParts
      status
      progress
      uploadedSize
      error
      createdAt
      updatedAt
      completedAt
    }
  }
`;

// Track Processing Mutations (user-triggered)
export const GENERATE_TRACK_TRANSCRIPT = gql`
  mutation GenerateTrackTranscript($trackId: ID!) {
    generateTrackTranscript(trackId: $trackId) {
      success
      message
    }
  }
`;

export const GENERATE_AI_VOICE = gql`
  mutation GenerateAIVoice($trackId: ID!, $voiceId: String, $targetLanguage: String) {
    generateAIVoice(trackId: $trackId, voiceId: $voiceId, targetLanguage: $targetLanguage) {
      success
      message
    }
  }
`;
