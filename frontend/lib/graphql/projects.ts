import { gql } from '@apollo/client';
import { SESSION_FRAGMENT } from './sessions';

// Fragments
export const PROJECT_FRAGMENT = gql`
  fragment ProjectFields on Project {
    id
    name
    description
    thumbnail
    shareLink
    recordingCount
    editCount
    exportCount
    createdAt
    updatedAt
    lastViewedAt
  }
`;

export const RECORDING_FRAGMENT = gql`
  fragment RecordingFields on Recording {
    id
    projectId
    name
    duration
    thumbnail
    status
    tracks {
      id
      name
      type
      url
      duration
      speakerName
      status
      hidden
      targetLanguage
      voiceId
      waveformData
    }
    transcript {
      language
      words {
        start
        end
        text
        confidence
      }
      fullText
      duration
      generatedAt
    }
    transcriptStatus
    createdAt
    updatedAt
  }
`;

export const EDIT_FRAGMENT = gql`
  fragment EditFields on Edit {
    id
    projectId
    recordingId
    name
    timeline
    thumbnail
    duration
    createdAt
    updatedAt
  }
`;

export const EXPORT_FRAGMENT = gql`
  fragment ExportFields on Export {
    id
    projectId
    recordingId
    editId
    name
    format
    resolution
    url
    status
    createdAt
    updatedAt
  }
`;

// Queries
export const GET_PROJECTS = gql`
  ${PROJECT_FRAGMENT}
  ${SESSION_FRAGMENT}
  query GetProjects($sortBy: SortBy) {
    projects(sortBy: $sortBy) {
      ...ProjectFields
      session {
        ...SessionFields
      }
    }
  }
`;

export const GET_PROJECT = gql`
  ${PROJECT_FRAGMENT}
  ${RECORDING_FRAGMENT}
  ${EDIT_FRAGMENT}
  ${EXPORT_FRAGMENT}
  ${SESSION_FRAGMENT}
  query GetProject($id: ID!) {
    project(id: $id) {
      ...ProjectFields
      recordings {
        ...RecordingFields
      }
      edits {
        ...EditFields
      }
      exports {
        ...ExportFields
      }
      session {
        ...SessionFields
      }
    }
  }
`;

export const GET_PROJECT_BY_SESSION = gql`
  ${PROJECT_FRAGMENT}
  query GetProjectBySession($sessionId: ID!) {
    projectBySession(sessionId: $sessionId) {
      ...ProjectFields
    }
  }
`;

export const GET_RECORDING = gql`
  ${RECORDING_FRAGMENT}
  query GetRecording($id: ID!) {
    recording(id: $id) {
      ...RecordingFields
    }
  }
`;

export const GET_EDIT = gql`
  ${EDIT_FRAGMENT}
  query GetEdit($id: ID!) {
    edit(id: $id) {
      ...EditFields
    }
  }
`;

export const GET_PROJECT_EXPORTS = gql`
  ${EXPORT_FRAGMENT}
  query GetProjectExports($projectId: ID!) {
    projectExports(projectId: $projectId) {
      ...ExportFields
    }
  }
`;

// Mutations
export const CREATE_PROJECT = gql`
  ${PROJECT_FRAGMENT}
  mutation CreateProject($input: CreateProjectInput!) {
    createProject(input: $input) {
      success
      message
      project {
        ...ProjectFields
      }
    }
  }
`;

export const UPDATE_PROJECT = gql`
  ${PROJECT_FRAGMENT}
  mutation UpdateProject($id: ID!, $input: UpdateProjectInput!) {
    updateProject(id: $id, input: $input) {
      success
      message
      project {
        ...ProjectFields
      }
    }
  }
`;

export const DELETE_PROJECT = gql`
  mutation DeleteProject($id: ID!) {
    deleteProject(id: $id) {
      success
      message
    }
  }
`;

export const GENERATE_SHARE_LINK = gql`
  ${PROJECT_FRAGMENT}
  mutation GenerateShareLink($id: ID!) {
    generateShareLink(id: $id) {
      success
      message
      project {
        ...ProjectFields
      }
    }
  }
`;

export const REMOVE_SHARE_LINK = gql`
  ${PROJECT_FRAGMENT}
  mutation RemoveShareLink($id: ID!) {
    removeShareLink(id: $id) {
      success
      message
      project {
        ...ProjectFields
      }
    }
  }
`;

export const UPLOAD_FILE = gql`
  ${RECORDING_FRAGMENT}
  mutation UploadFile($input: UploadFileInput!) {
    uploadFile(input: $input) {
      success
      message
      recording {
        ...RecordingFields
      }
    }
  }
`;

export const UPDATE_RECORDING = gql`
  ${RECORDING_FRAGMENT}
  mutation UpdateRecording($id: ID!, $input: UpdateRecordingInput!) {
    updateRecording(id: $id, input: $input) {
      success
      message
      recording {
        ...RecordingFields
      }
    }
  }
`;

export const MOVE_RECORDING = gql`
  ${RECORDING_FRAGMENT}
  mutation MoveRecording($recordingId: ID!, $targetProjectId: ID!) {
    moveRecording(recordingId: $recordingId, targetProjectId: $targetProjectId) {
      success
      message
      recording {
        ...RecordingFields
      }
    }
  }
`;

export const DELETE_RECORDING = gql`
  mutation DeleteRecording($id: ID!) {
    deleteRecording(id: $id) {
      success
      message
    }
  }
`;

export const CREATE_EDIT = gql`
  ${EDIT_FRAGMENT}
  mutation CreateEdit($input: CreateEditInput!) {
    createEdit(input: $input) {
      success
      message
      edit {
        ...EditFields
      }
    }
  }
`;

export const UPDATE_EDIT = gql`
  ${EDIT_FRAGMENT}
  mutation UpdateEdit($id: ID!, $input: UpdateEditInput!) {
    updateEdit(id: $id, input: $input) {
      success
      message
      edit {
        ...EditFields
      }
    }
  }
`;

export const DELETE_EDIT = gql`
  mutation DeleteEdit($id: ID!) {
    deleteEdit(id: $id) {
      success
      message
    }
  }
`;

export const CREATE_EXPORT = gql`
  ${EXPORT_FRAGMENT}
  mutation CreateExport($input: CreateExportInput!) {
    createExport(input: $input) {
      success
      message
      export {
        ...ExportFields
      }
    }
  }
`;

export const DELETE_EXPORT = gql`
  mutation DeleteExport($id: ID!) {
    deleteExport(id: $id) {
      success
      message
    }
  }
`;

export const GET_QUEUE_POSITIONS = gql`
  query GetQueuePositions {
    queuePositions {
      recordingId
      trackId
      position
      queueType
    }
  }
`;
