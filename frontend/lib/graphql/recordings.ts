import { gql } from '@apollo/client';

export const CREATE_STUDIO_RECORDING = gql`
  mutation CreateStudioRecording($input: CreateStudioRecordingInput!) {
    createStudioRecording(input: $input) {
      success
      message
      recording {
        id
        projectId
        name
        duration
        status
        createdAt
      }
    }
  }
`;

export const FINALIZE_RECORDING = gql`
  mutation FinalizeRecording($input: FinalizeRecordingInput!) {
    finalizeRecording(input: $input) {
      success
      message
      tempRecordingId
    }
  }
`;

export const GET_RECORDING = gql`
  query GetRecording($id: ID!) {
    recording(id: $id) {
      id
      projectId
      name
      fileUrl
      fileType
      duration
      thumbnail
      videoUrl
      speakerCount
      createdAt
      updatedAt
      tracks {
        id
        name
        type
        url
        duration
        status
        speakerName
        hidden
        waveformData
      }
    }
  }
`;

export const UPDATE_RECORDING = gql`
  mutation UpdateRecording($id: ID!, $input: UpdateRecordingInput!) {
    updateRecording(id: $id, input: $input) {
      success
      message
      recording {
        id
        name
        fileUrl
        fileType
        duration
        thumbnail
        speakerCount
        createdAt
        updatedAt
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

export const GENERATE_TRANSCRIPT = gql`
  mutation GenerateTranscript($recordingId: ID!) {
    generateTranscript(recordingId: $recordingId) {
      success
      message
      recording {
        id
        transcriptStatus
      }
    }
  }
`;

export const CREATE_TRACK = gql`
  mutation CreateTrack($input: CreateTrackInput!) {
    createTrack(input: $input) {
      success
      message
      track {
        id
        recordingId
        speakerName
        startTime
        endTime
        text
        language
        createdAt
        updatedAt
      }
    }
  }
`;

export const UPDATE_TRACK = gql`
  mutation UpdateTrack($id: ID!, $input: UpdateTrackInput!) {
    updateTrack(id: $id, input: $input) {
      success
      message
      track {
        id
        recordingId
        speakerName
        startTime
        endTime
        text
        language
        createdAt
        updatedAt
      }
    }
  }
`;

export const DELETE_TRACK = gql`
  mutation DeleteTrack($id: ID!) {
    deleteTrack(id: $id) {
      success
      message
    }
  }
`;
