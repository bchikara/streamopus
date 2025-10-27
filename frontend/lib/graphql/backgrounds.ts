import { gql } from '@apollo/client';

export const UPLOAD_BACKGROUND = gql`
  mutation UploadBackground($file: Upload!, $name: String!) {
    uploadBackground(file: $file, name: $name) {
      id
      url
      name
      createdAt
    }
  }
`;

export const GET_USER_BACKGROUNDS = gql`
  query GetUserBackgrounds {
    userBackgrounds {
      id
      url
      name
      createdAt
    }
  }
`;

export const DELETE_BACKGROUND = gql`
  mutation DeleteBackground($id: ID!) {
    deleteBackground(id: $id) {
      success
    }
  }
`;
