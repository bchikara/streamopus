import { gql } from '@apollo/client';

export const USER_FRAGMENT = gql`
  fragment UserFields on User {
    id
    name
    email
    picture
    bio
    provider
    emailVerified
    useCase
    teamSize
    socialLinks {
      website
      twitter
      instagram
      linkedin
      youtube
      tiktok
      facebook
    }
    createdAt
    updatedAt
  }
`;

export const GET_ME = gql`
  ${USER_FRAGMENT}
  query GetMe {
    me {
      ...UserFields
    }
  }
`;

export const UPDATE_PROFILE = gql`
  ${USER_FRAGMENT}
  mutation UpdateProfile($input: UpdateProfileInput!) {
    updateProfile(input: $input) {
      ...UserFields
    }
  }
`;
