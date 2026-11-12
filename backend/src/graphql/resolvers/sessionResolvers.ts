import { GraphQLError } from 'graphql';
import mongoose, { HydratedDocument } from 'mongoose';
import Session, { ISession } from '../../models/Session';
import { stopProgramRecording } from '../../services/programRecording';
import { GraphQLContext } from '../context';

type ParticipantEvent = ISession['participantEvents'][number];
type SessionParent = HydratedDocument<ISession>;

function requireAuth(context: GraphQLContext) {
  if (!context.user) {
    throw new GraphQLError('Not authenticated', { extensions: { code: 'UNAUTHENTICATED' } });
  }
}

function requireValidId(id: string) {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new GraphQLError('Invalid ID', { extensions: { code: 'BAD_USER_INPUT' } });
  }
}

function serializeSession(session: ISession) {
  return {
    id: String(session._id),
    userId: session.userId.toString(),
    name: session.name,
    date: session.date instanceof Date ? session.date.toISOString() : session.date,
    startTime: session.startTime,
    endTime: session.endTime,
    timezone: session.timezone,
    description: session.description,
    invitees: session.invitees,
    preRecordedContent: session.preRecordedContent,
    audienceRegistration: session.audienceRegistration,
    liveStreamDestinations: session.liveStreamDestinations,
    status: session.status,
    startedAt: session.startedAt?.toISOString?.() ?? session.startedAt,
    endedAt: session.endedAt?.toISOString?.() ?? session.endedAt,
    recordingActive: session.recordingActive || false,
    recordingStartTime: session.recordingStartTime?.toISOString?.() ?? session.recordingStartTime,
    recordingEndTime: session.recordingEndTime?.toISOString?.() ?? session.recordingEndTime,
    participantEvents: (session.participantEvents || []).map((evt: ParticipantEvent) => ({
      participantId: evt.participantId,
      event: evt.event,
      timestamp: evt.timestamp?.toISOString?.() ?? evt.timestamp,
      sessionOffset: evt.sessionOffset,
    })),
    createdAt: session.createdAt?.toISOString?.() ?? session.createdAt,
    updatedAt: session.updatedAt?.toISOString?.() ?? session.updatedAt,
  };
}

export const sessionResolvers = {
  Query: {
    // Used by studio pages (setup + live view) — correct GraphQL use
    session: async (_: unknown, { id }: { id: string }, context: GraphQLContext) => {
      try {
        requireAuth(context);
        requireValidId(id);
        const session = await Session.findById(id);
        if (!session) throw new GraphQLError('Session not found', { extensions: { code: 'NOT_FOUND' } });
        return serializeSession(session);
      } catch (error) {
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Failed to fetch session', { extensions: { code: 'INTERNAL_SERVER_ERROR' } });
      }
    },

  },

  Mutation: {
    startSessionRecording: async (_: unknown, { sessionId }: { sessionId: string }, context: GraphQLContext) => {
      try {
        requireAuth(context);
        requireValidId(sessionId);
        const session = await Session.findById(sessionId);
        if (!session) throw new GraphQLError('Session not found', { extensions: { code: 'NOT_FOUND' } });
        session.recordingActive = true;
        session.recordingStartTime = new Date();
        if (!session.startedAt) { session.startedAt = new Date(); session.status = 'active'; }
        await session.save();
        return serializeSession(session);
      } catch (error) {
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Failed to start recording', { extensions: { code: 'INTERNAL_SERVER_ERROR' } });
      }
    },

    stopSessionRecording: async (_: unknown, { sessionId }: { sessionId: string }, context: GraphQLContext) => {
      try {
        requireAuth(context);
        requireValidId(sessionId);
        const session = await Session.findById(sessionId);
        if (!session) throw new GraphQLError('Session not found', { extensions: { code: 'NOT_FOUND' } });
        session.recordingActive = false;
        session.recordingEndTime = new Date();
        await session.save();
        await stopProgramRecording(sessionId);
        return serializeSession(session);
      } catch (error) {
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Failed to stop recording', { extensions: { code: 'INTERNAL_SERVER_ERROR' } });
      }
    },

    trackParticipantEvent: async (
      _: unknown,
      { sessionId, participantId, event }: { sessionId: string; participantId: string; event: string },
      context: GraphQLContext
    ) => {
      try {
        requireAuth(context);
        requireValidId(sessionId);
        const session = await Session.findById(sessionId);
        if (!session) throw new GraphQLError('Session not found', { extensions: { code: 'NOT_FOUND' } });
        const now = new Date();
        const sessionOffset = now.getTime() - (session.startedAt || now).getTime();
        if (!session.participantEvents) session.participantEvents = [];
        session.participantEvents.push({
          participantId,
          event: event as 'joined' | 'left' | 'reconnected' | 'disconnected',
          timestamp: now,
          sessionOffset,
        });
        await session.save();
        return serializeSession(session);
      } catch (error) {
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Failed to track participant event', { extensions: { code: 'INTERNAL_SERVER_ERROR' } });
      }
    },

  },

  Session: {
    id: (parent: SessionParent) => parent.id || String(parent._id),
    userId: (parent: SessionParent) => parent.userId ? String(parent.userId) : parent.userId,
    projectId: (parent: SessionParent) => {
      const proj = parent.projectId as mongoose.Types.ObjectId | { _id: mongoose.Types.ObjectId } | undefined;
      if (!proj) return null;
      return String('_id' in proj ? proj._id : proj);
    },
    project: (parent: SessionParent) => parent.projectId || null,
    date: (parent: SessionParent) => parent.date?.toISOString ? parent.date.toISOString() : parent.date,
    startedAt: (parent: SessionParent) => parent.startedAt?.toISOString ? parent.startedAt.toISOString() : parent.startedAt,
    endedAt: (parent: SessionParent) => parent.endedAt?.toISOString ? parent.endedAt.toISOString() : parent.endedAt,
    recordingActive: (parent: SessionParent) => parent.recordingActive || false,
    recordingStartTime: (parent: SessionParent) => parent.recordingStartTime?.toISOString ? parent.recordingStartTime.toISOString() : parent.recordingStartTime,
    recordingEndTime: (parent: SessionParent) => parent.recordingEndTime?.toISOString ? parent.recordingEndTime.toISOString() : parent.recordingEndTime,
    participantEvents: (parent: SessionParent) => {
      if (!parent.participantEvents) return [];
      return parent.participantEvents.map((evt: ParticipantEvent) => ({
        participantId: evt.participantId,
        event: evt.event,
        timestamp: evt.timestamp?.toISOString ? evt.timestamp.toISOString() : evt.timestamp,
        sessionOffset: evt.sessionOffset,
      }));
    },
    script: () => null,
    createdAt: (parent: SessionParent) => parent.createdAt?.toISOString ? parent.createdAt.toISOString() : parent.createdAt,
    updatedAt: (parent: SessionParent) => parent.updatedAt?.toISOString ? parent.updatedAt.toISOString() : parent.updatedAt,
  },
};
