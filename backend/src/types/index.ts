// ─── API Response ─────────────────────────────────────────────────────────────

export interface ApiResponse<T = unknown> {
  success: boolean;
  message?: string;
  data?: T;
  errors?: ValidationError[];
}

export interface ValidationError {
  field: string;
  message: string;
}

// ─── Auth ─────────────────────────────────────────────────────────────────────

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

export interface TokenPayload {
  userId: string;
  email: string;
}

export interface AuthRequest extends Express.Request {
  user?: {
    userId: string;
    email: string;
  };
}

// ─── User Profile ─────────────────────────────────────────────────────────────

export interface UserProfileUpdate {
  name?: string;
  bio?: string;
  website?: string;
  twitter?: string;
  instagram?: string;
  linkedin?: string;
  youtube?: string;
  tiktok?: string;
  facebook?: string;
  recordingTermsUrl?: string | null;
}

// ─── GraphQL ──────────────────────────────────────────────────────────────────

export interface GraphQLContext {
  req: import('express').Request;
  res: import('express').Response;
  user: { userId: string } | null;
}

// ─── Re-exports ───────────────────────────────────────────────────────────────

export * from './studio';
export * from './services';
export * from './jobs';
