export interface ApiResponse<T = unknown> {
  success: boolean;
  message?: string;
  data?: T;
  errors?: Array<{ field?: string; message: string }>;
  error?: string;
}

export interface UserProfileData {
  name?: string;
  bio?: string;
  website?: string;
  twitter?: string;
  instagram?: string;
  linkedin?: string;
  youtube?: string;
  tiktok?: string;
  facebook?: string;
}

export interface SignupData {
  name: string;
  email: string;
  password: string;
  useCase?: string;
  teamSize?: string;
}

export interface SigninData {
  email: string;
  password: string;
}

export interface AuthTokenPayload {
  accessToken: string;
  user: {
    id: string;
    name: string;
    email: string;
    picture?: string;
    provider?: string;
    emailVerified: boolean;
  };
}

export interface AuthResponse {
  success: boolean;
  message?: string;
  data?: AuthTokenPayload;
}
