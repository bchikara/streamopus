import { gql } from 'graphql-tag';

export const userTypeDefs = gql`
  enum Provider {
    local
    google
    github
    guest
  }

  enum UseCase {
    podcasting
    gaming
    education
    business
    content
    other
  }

  enum TeamSize {
    solo
    SMALL # 2-5
    MEDIUM # 6-10
    LARGE # 11-50
    XLARGE # 50+
  }

  type SocialLinks {
    website: String
    twitter: String
    instagram: String
    linkedin: String
    youtube: String
    tiktok: String
    facebook: String
  }

  type User {
    id: ID!
    name: String!
    email: String!
    picture: String
    bio: String
    provider: Provider!
    emailVerified: Boolean!
    useCase: UseCase
    teamSize: TeamSize
    socialLinks: SocialLinks
    createdAt: String!
    updatedAt: String!
  }

  type AuthPayload {
    success: Boolean!
    message: String!
    user: User
    token: String
  }

  input SignupInput {
    name: String!
    email: String!
    password: String!
    useCase: UseCase
    teamSize: TeamSize
  }

  input SigninInput {
    email: String!
    password: String!
  }

  input UpdateProfileInput {
    name: String
    bio: String
    picture: String
    useCase: UseCase
    teamSize: TeamSize
    website: String
    twitter: String
    instagram: String
    linkedin: String
    youtube: String
    tiktok: String
    facebook: String
  }

  input OAuthInput {
    code: String!
    provider: Provider!
  }

  input ForgotPasswordInput {
    email: String!
  }

  input ResetPasswordInput {
    token: String!
    password: String!
  }

  type Query {
    me: User
    user(id: ID!): User
  }

  type Mutation {
    # Sign-in, sign-up, password and OAuth live in REST (/api/auth, /api/oauth).
    updateProfile(input: UpdateProfileInput!): User!
  }
`;
