import { GraphQLUpload } from 'graphql-upload-ts';

// File uploads are fully handled by REST: POST /api/upload
export const uploadResolvers = {
  Upload: GraphQLUpload,
  Mutation: {},
};
