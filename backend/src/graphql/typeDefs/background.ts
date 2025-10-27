export const backgroundTypeDefs = `#graphql
  type Background {
    id: ID!
    userId: ID!
    url: String!
    name: String!
    createdAt: String!
    updatedAt: String!
  }

  type DeleteBackgroundResponse {
    success: Boolean!
  }

  extend type Query {
    userBackgrounds: [Background!]!
  }

  extend type Mutation {
    uploadBackground(file: Upload!, name: String!): Background!
    deleteBackground(id: ID!): DeleteBackgroundResponse!
  }
`;
