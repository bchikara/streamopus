import { userResolvers } from './userResolvers';
import { sessionResolvers } from './sessionResolvers';
import projectResolvers from './projectResolvers';
import { transcriptResolvers } from './transcriptResolvers';
import { backgroundResolvers } from './backgroundResolvers';
import { uploadResolvers } from './uploadResolvers';
import { aiVoiceResolvers } from '../../resolvers/aiVoiceResolvers';
import chunkResolvers from './chunkResolvers';
import multipartUploadResolvers from './multipartUploadResolvers';

// Combine all resolvers into a single object
export const resolvers = {
  Upload: uploadResolvers.Upload, // GraphQL Upload scalar
  Query: {
    ...userResolvers.Query,
    ...sessionResolvers.Query,
    ...projectResolvers.Query,
    ...transcriptResolvers.Query,
    ...backgroundResolvers.Query,
    ...aiVoiceResolvers.Query,
    ...chunkResolvers.Query,
    ...multipartUploadResolvers.Query, // R2 multipart upload queries
  },
  Mutation: {
    ...userResolvers.Mutation,
    ...sessionResolvers.Mutation,
    ...projectResolvers.Mutation,
    ...transcriptResolvers.Mutation,
    ...backgroundResolvers.Mutation,
    ...uploadResolvers.Mutation, // File upload mutations
    ...aiVoiceResolvers.Mutation,
    ...chunkResolvers.Mutation,
    ...multipartUploadResolvers.Mutation, // R2 multipart upload mutations
  },
  Project: projectResolvers.Project,
  Session: sessionResolvers.Session,
  Recording: projectResolvers.Recording,
  Edit: projectResolvers.Edit,
  Export: projectResolvers.Export,
  Background: backgroundResolvers.Background,
};
