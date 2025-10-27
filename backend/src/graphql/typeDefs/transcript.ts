import { gql } from 'graphql-tag';

export const transcriptTypeDefs = gql`
  type Translation {
    language: String!
    fullText: String!
    translatedAt: String!
  }

  type TranscriptDetail {
    id: ID!
    recordingId: ID!
    language: String!
    words: [TranscriptWord!]!
    fullText: String!
    duration: Float!
    translations: [Translation!]!
    generatedAt: String!
    createdAt: String!
    updatedAt: String!
  }

  type TranscriptPayload {
    success: Boolean!
    message: String!
    transcript: TranscriptDetail
  }

  input SaveTranslationInput {
    recordingId: ID!
    targetLanguage: String!
    translatedText: String!
  }

  extend type Query {
    transcript(recordingId: ID!): TranscriptDetail
  }

  extend type Mutation {
    saveTranslation(input: SaveTranslationInput!): TranscriptPayload!
  }
`;
