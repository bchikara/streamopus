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
