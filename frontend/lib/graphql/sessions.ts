import { gql } from '@apollo/client';

export const SESSION_FRAGMENT = gql`
  fragment SessionFields on Session {
    id
    name
    status
    date
    startTime
    endTime
    timezone
    createdAt
    updatedAt
  }
`;
