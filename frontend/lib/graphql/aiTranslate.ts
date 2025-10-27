import { gql } from '@apollo/client';

export const TRANSLATE_AUDIO_TRACK = gql`
  mutation TranslateAudioTrack($input: TranslateAudioInput!) {
    translateAudioTrack(input: $input) {
      success
      message
      recording {
        id
        name
        tracks {
          id
          name
          type
          url
          duration
          status
          hidden
        }
      }
      audioTrackId
    }
  }
`;
