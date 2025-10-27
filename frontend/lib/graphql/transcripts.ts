import { gql } from '@apollo/client';

/**
 * Query to fetch transcript by recording ID
 */
export const GET_TRANSCRIPT = gql`
  query GetTranscript($recordingId: ID!) {
    transcript(recordingId: $recordingId) {
      id
      recordingId
      language
      words {
        start
        end
        text
        confidence
      }
      fullText
      duration
      translations {
        language
        fullText
        translatedAt
      }
      generatedAt
      createdAt
      updatedAt
    }
  }
`;

/**
 * Mutation to save translation
 */
export const SAVE_TRANSLATION = gql`
  mutation SaveTranslation($input: SaveTranslationInput!) {
    saveTranslation(input: $input) {
      success
      message
      transcript {
        id
        recordingId
        language
        words {
          start
          end
          text
          confidence
        }
        fullText
        duration
        translations {
          language
          fullText
          translatedAt
        }
        generatedAt
        createdAt
        updatedAt
      }
    }
  }
`;

/**
 * Mutation to generate transcript (kept for backward compatibility)
 */
export const GENERATE_TRANSCRIPT = gql`
  mutation GenerateTranscript($recordingId: ID!) {
    generateTranscript(recordingId: $recordingId) {
      success
      message
      recording {
        id
        transcriptStatus
        transcriptId
      }
    }
  }
`;
