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
    sessionId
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
      sessions {
        id
        name
        date
        startTime
        endTime
        timezone
        status
        recordingActive
        shareToken
        invitees {
          email
          role
        }
      }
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

