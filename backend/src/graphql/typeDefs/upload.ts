export const uploadTypeDefs = `#graphql
  scalar Upload

  type UploadResult {
    id: ID!
    filename: String!
    originalName: String!
    url: String!
    path: String!
    size: Int!
    type: String!
    mimeType: String!
    createdAt: String!
  }

  extend type Mutation {
    uploadMediaFile(file: Upload!, projectId: ID, name: String): UploadResult!
    uploadVideoFile(file: Upload!, projectId: ID, name: String): UploadResult!
    uploadAudioFile(file: Upload!, projectId: ID, name: String): UploadResult!
    uploadImageFile(file: Upload!, projectId: ID, name: String): UploadResult!
    uploadMediaFiles(files: [Upload!]!, projectId: ID): [UploadResult!]!
  }
`;
