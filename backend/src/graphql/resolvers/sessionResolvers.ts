import mongoose, { HydratedDocument } from 'mongoose';
import { ISession } from '../../models/Session';

type ParticipantEvent = ISession['participantEvents'][number];
type SessionParent = HydratedDocument<ISession>;

export const sessionResolvers = {
  Query: {
  },

  Mutation: {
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
