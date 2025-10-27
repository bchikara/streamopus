import { gql } from 'graphql-tag';

export const aiVoiceTypeDefs = gql`
  type VoiceOption {
    id: ID!
    name: String!
    gender: VoiceGender!
    provider: VoiceProvider!
    voiceId: String!
    description: String!
    previewUrl: String
  }

  enum VoiceGender {
    male
    female
    neutral
  }

  enum VoiceProvider {
    free
    openai
    elevenlabs
    google
  }

  enum AudioFormat {
    mp3
    opus
    aac
    flac
  }

  input GenerateVoiceInput {
    text: String!
    voiceId: String!
    projectId: String!
    speed: Float
    format: AudioFormat
  }

  type GenerateVoiceResult {
    success: Boolean!
    message: String!
    audioUrl: String
    duration: Int
    voiceName: String
    fileSize: Int
  }

  extend type Query {
    voiceOptions: [VoiceOption!]!
    voiceOptionsByGender(gender: VoiceGender!): [VoiceOption!]!
  }

  extend type Mutation {
    generateAIVoice(input: GenerateVoiceInput!): GenerateVoiceResult!
    generateVoicePreview(voiceId: String!): GenerateVoiceResult!
  }
`;
