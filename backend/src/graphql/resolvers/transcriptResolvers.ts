import { Transcript } from '../../models/Transcript';
import { logger } from '../../utils/logger';

export const transcriptResolvers = {
  Query: {
    transcript: async (_: unknown, { recordingId }: { recordingId: string }) => {
      try {
        const transcript = await Transcript.findOne({ recordingId });
        return transcript || null;
      } catch (error) {
        logger.error('Error fetching transcript:', error as Error);
        throw new Error('Failed to fetch transcript');
      }
    },
  },
};
