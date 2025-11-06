import { gql } from '@apollo/client';

// Fragments
export const INVITEE_FRAGMENT = gql`
  fragment InviteeFields on Invitee {
    email
    role
  }
`;

export const SESSION_FRAGMENT = gql`
  ${INVITEE_FRAGMENT}
  fragment SessionFields on Session {
    id
    userId
    name
    date
    startTime
    endTime
    timezone
    description
    invitees {
      ...InviteeFields
    }
    preRecordedContent
    audienceRegistration
    liveStreamDestinations
    status
    script
    createdAt
    updatedAt
  }
`;

// Queries
export const GET_SESSIONS = gql`
  ${SESSION_FRAGMENT}
  query GetSessions {
    sessions {
      ...SessionFields
    }
  }
`;

export const GET_SESSION = gql`
  ${SESSION_FRAGMENT}
  query GetSession($id: ID!) {
    session(id: $id) {
      ...SessionFields
    }
  }
`;

export const GET_MY_SESSIONS = gql`
  ${SESSION_FRAGMENT}
  query GetMySessions {
    mySessions {
      ...SessionFields
    }
  }
`;

// Mutations
export const CREATE_SESSION = gql`
  ${SESSION_FRAGMENT}
  mutation CreateSession($input: CreateSessionInput!) {
    createSession(input: $input) {
      ...SessionFields
    }
  }
`;

export const UPDATE_SESSION = gql`
  ${SESSION_FRAGMENT}
  mutation UpdateSession($id: ID!, $input: UpdateSessionInput!) {
    updateSession(id: $id, input: $input) {
      ...SessionFields
    }
  }
`;

export const DELETE_SESSION = gql`
  mutation DeleteSession($id: ID!) {
    deleteSession(id: $id) {
      success
      message
    }
  }
`;

export const SEND_INVITE = gql`
  mutation SendInvite($input: SendInviteInput!) {
    sendInvite(input: $input) {
      success
      message
    }
  }
`;

// Script Operations
export const GET_SESSION_SCRIPT = gql`
  query GetSessionScript($id: ID!) {
    sessionScript(id: $id)
  }
`;

export const UPDATE_SESSION_SCRIPT = gql`
  mutation UpdateSessionScript($id: ID!, $content: String!) {
    updateSessionScript(id: $id, content: $content)
  }
`;
