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
    signup(input: SignupInput!): AuthPayload!
    verifyEmail(token: String!): AuthPayload!
    signin(input: SigninInput!): AuthPayload!
    googleAuth(token: String!): AuthPayload!
    githubAuth(code: String!): AuthPayload!
    updateProfile(input: UpdateProfileInput!): User!
    deleteAccount: AuthPayload!
    forgotPassword(input: ForgotPasswordInput!): AuthPayload!
    resetPassword(input: ResetPasswordInput!): AuthPayload!
    resendVerification(email: String!): AuthPayload!
    logout: AuthPayload!
  }
`;
