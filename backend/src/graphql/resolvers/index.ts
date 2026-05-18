import { userResolvers } from './userResolvers';
import { oauthResolvers } from './oauthResolvers';
import { sessionResolvers } from './sessionResolvers';
import projectResolvers from './projectResolvers';
import { recordingResolvers } from './recordingResolvers';
import { editExportResolvers } from './editExportResolvers';
import { transcriptResolvers } from './transcriptResolvers';
import { backgroundResolvers } from './backgroundResolvers';
import { uploadResolvers } from './uploadResolvers';
import chunkResolvers from './chunkResolvers';
import multipartUploadResolvers from './multipartUploadResolvers';

export const resolvers = {
  Upload: uploadResolvers.Upload,
  Query: {
    ...userResolvers.Query,
    ...sessionResolvers.Query,
    ...projectResolvers.Query,
    ...recordingResolvers.Query,
    ...editExportResolvers.Query,
    ...transcriptResolvers.Query,
    ...chunkResolvers.Query,
    ...multipartUploadResolvers.Query,
  },
  Mutation: {
    ...userResolvers.Mutation,
    ...oauthResolvers.Mutation,
    ...sessionResolvers.Mutation,
    ...projectResolvers.Mutation,
    ...recordingResolvers.Mutation,
    ...editExportResolvers.Mutation,
    ...multipartUploadResolvers.Mutation,
    ...chunkResolvers.Mutation,
  },
  Project: projectResolvers.Project,
  Session: sessionResolvers.Session,
  Recording: recordingResolvers.Recording,
  Edit: editExportResolvers.Edit,
  Export: editExportResolvers.Export,
  Background: backgroundResolvers.Background,
};
