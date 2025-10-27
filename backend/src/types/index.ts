// API Response Types
export interface ApiResponse<T = any> {
  success: boolean;
  message?: string;
  data?: T;
  errors?: ValidationError[];
}

export interface ValidationError {
  field: string;
  message: string;
}

// User Profile Types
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
}

// Auth Types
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

// Request Types
export interface AuthRequest extends Express.Request {
  user?: {
    userId: string;
    email: string;
  };
}
