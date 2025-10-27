import { gql } from '@apollo/client';

// Fragments
export const VOICE_OPTION_FRAGMENT = gql`
  fragment VoiceOptionFields on VoiceOption {
    id
    name
    gender
    provider
    voiceId
    description
    previewUrl
  }
`;

// Queries
export const GET_VOICE_OPTIONS = gql`
  ${VOICE_OPTION_FRAGMENT}
  query GetVoiceOptions {
    voiceOptions {
      ...VoiceOptionFields
    }
  }
`;

export const GET_VOICE_OPTIONS_BY_GENDER = gql`
  ${VOICE_OPTION_FRAGMENT}
  query GetVoiceOptionsByGender($gender: VoiceGender!) {
    voiceOptionsByGender(gender: $gender) {
      ...VoiceOptionFields
    }
  }
`;

// Mutations
export const GENERATE_AI_VOICE = gql`
  mutation GenerateAIVoice($input: GenerateVoiceInput!) {
    generateAIVoice(input: $input) {
      success
      message
      audioUrl
      duration
      voiceName
      fileSize
    }
  }
`;

export const GENERATE_AI_VOICE_RECORDING = gql`
  mutation GenerateAIVoiceRecording($input: GenerateVoiceInput!) {
    generateAIVoiceRecording(input: $input) {
      success
      message
      recording {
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
          status
        }
      }
    }
  }
`;

export const GENERATE_VOICE_PREVIEW = gql`
  mutation GenerateVoicePreview($voiceId: String!) {
    generateVoicePreview(voiceId: $voiceId) {
      success
      message
      audioUrl
      duration
      voiceName
      fileSize
    }
  }
`;
