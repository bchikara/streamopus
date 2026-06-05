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

