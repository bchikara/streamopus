import { gql } from '@apollo/client';

// Fragments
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

// Queries
export const GET_ME = gql`
  ${USER_FRAGMENT}
  query GetMe {
    me {
      ...UserFields
    }
  }
`;

export const GET_USER = gql`
  ${USER_FRAGMENT}
  query GetUser($id: ID!) {
    user(id: $id) {
      ...UserFields
    }
  }
`;

// Mutations
export const SIGNUP = gql`
  ${USER_FRAGMENT}
  mutation Signup($input: SignupInput!) {
    signup(input: $input) {
      success
      message
      user {
        ...UserFields
      }
      token
    }
  }
`;

export const SIGNIN = gql`
  ${USER_FRAGMENT}
  mutation Signin($input: SigninInput!) {
    signin(input: $input) {
      success
      message
      user {
        ...UserFields
      }
      token
    }
  }
`;

export const VERIFY_EMAIL = gql`
  ${USER_FRAGMENT}
  mutation VerifyEmail($token: String!) {
    verifyEmail(token: $token) {
      success
      message
      user {
        ...UserFields
      }
      token
    }
  }
`;

export const GOOGLE_AUTH = gql`
  ${USER_FRAGMENT}
  mutation GoogleAuth($token: String!) {
    googleAuth(token: $token) {
      success
      message
      user {
        ...UserFields
      }
      token
    }
  }
`;

export const GITHUB_AUTH = gql`
  ${USER_FRAGMENT}
  mutation GithubAuth($code: String!) {
    githubAuth(code: $code) {
      success
      message
      user {
        ...UserFields
      }
      token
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

export const DELETE_ACCOUNT = gql`
  mutation DeleteAccount {
    deleteAccount {
      success
      message
    }
  }
`;

export const FORGOT_PASSWORD = gql`
  mutation ForgotPassword($input: ForgotPasswordInput!) {
    forgotPassword(input: $input) {
      success
      message
    }
  }
`;

export const RESET_PASSWORD = gql`
  ${USER_FRAGMENT}
  mutation ResetPassword($input: ResetPasswordInput!) {
    resetPassword(input: $input) {
      success
      message
      user {
        ...UserFields
      }
      token
    }
  }
`;

export const RESEND_VERIFICATION = gql`
  mutation ResendVerification($email: String!) {
    resendVerification(email: $email) {
      success
      message
    }
  }
`;

export const LOGOUT = gql`
  mutation Logout {
    logout {
      success
      message
    }
  }
`;
