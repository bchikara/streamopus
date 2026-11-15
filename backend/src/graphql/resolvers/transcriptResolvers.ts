import { GraphQLError } from 'graphql';
import mongoose from 'mongoose';
import { Transcript } from '../../models/Transcript';
import { Project, Recording } from '../../models/Project';
import { GraphQLContext } from '../context';
import { logger } from '../../utils/logger';

export const transcriptResolvers = {
  Query: {
    // Only the owner of the show the recording lives in may read its transcript.
    transcript: async (_: unknown, { recordingId }: { recordingId: string }, context: GraphQLContext) => {
      if (!context.user) throw new GraphQLError('Not authenticated', { extensions: { code: 'UNAUTHENTICATED' } });
      if (!mongoose.Types.ObjectId.isValid(recordingId)) return null;
      try {
        const recording = await Recording.findById(recordingId).select('projectId');
        if (!recording || !(await Project.exists({ _id: recording.projectId, userId: context.user.userId }))) return null;
        return (await Transcript.findOne({ recordingId })) || null;
      } catch (error) {
        logger.error('Error fetching transcript:', error as Error);
        throw new GraphQLError('Failed to fetch transcript');
      }
    },
  },
};
