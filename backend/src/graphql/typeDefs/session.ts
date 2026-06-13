import { gql } from 'graphql-tag';

export const sessionTypeDefs = gql`
  enum SessionStatus {
    scheduled
    waiting
    active
    ended
    cancelled
  }

  enum InviteeRole {
    guest
    audience
    producer
  }

  enum ParticipantEventType {
    joined
    left
    reconnected
    disconnected
  }

  type Invitee {
    email: String!
    role: InviteeRole!
  }

  type ParticipantEvent {
    participantId: String!
    event: ParticipantEventType!
    timestamp: String!
    sessionOffset: Int!
  }

  type Session {
    id: ID!
    userId: ID!
    user: User
    projectId: ID
    project: Project
    name: String!
    date: String!
    startTime: String!
    endTime: String!
    timezone: String!
    description: String
    invitees: [Invitee!]!
    preRecordedContent: Boolean!
    audienceRegistration: Boolean!
    liveStreamDestinations: Boolean!
    preRecordedMediaIds: [ID!]!
    streamDestinations: [String!]!
    shareToken: String
    status: SessionStatus!
    startedAt: String
    endedAt: String
    recordingActive: Boolean!
    recordingStartTime: String
    recordingEndTime: String
    participantEvents: [ParticipantEvent!]!
    script: String
    createdAt: String!
    updatedAt: String!
  }

  input InviteeInput {
    email: String!
    role: InviteeRole!
  }

  input CreateSessionInput {
    name: String!
    date: String!
    startTime: String!
    endTime: String!
    timezone: String!
    description: String
    invitees: [InviteeInput!]
    preRecordedContent: Boolean
    audienceRegistration: Boolean
    liveStreamDestinations: Boolean
    preRecordedMediaIds: [ID!]
    streamDestinations: [String!]
    projectId: ID
  }

  input UpdateSessionInput {
    name: String
    date: String
    startTime: String
    endTime: String
    timezone: String
    description: String
    invitees: [InviteeInput!]
    preRecordedContent: Boolean
    audienceRegistration: Boolean
    liveStreamDestinations: Boolean
    preRecordedMediaIds: [ID!]
    streamDestinations: [String!]
    status: SessionStatus
    projectId: ID
  }

  input SendInviteInput {
    email: String!
    sessionName: String!
    sessionDate: String!
    sessionTime: String!
    inviterName: String!
  }

  type InviteResponse {
    success: Boolean!
    message: String!
  }

  extend type Query {
    sessions: [Session!]!
    session(id: ID!): Session
    mySessions: [Session!]!
    sessionScript(id: ID!): String
  }

  extend type Mutation {
    createSession(input: CreateSessionInput!): Session!
    updateSession(id: ID!, input: UpdateSessionInput!): Session!
    deleteSession(id: ID!): InviteResponse!
    sendInvite(input: SendInviteInput!): InviteResponse!
    updateSessionScript(id: ID!, content: String!): String
    startSessionRecording(sessionId: ID!): Session!
    stopSessionRecording(sessionId: ID!): Session!
    trackParticipantEvent(sessionId: ID!, participantId: String!, event: ParticipantEventType!): Session!
  }
`;
