// User Interface
export interface User {
  id: string;
  name: string;
  email: string;
  picture?: string;
  bio?: string;
  emailVerified: boolean;
  provider?: string;
  useCase?: string;
  teamSize?: string;
  // Social Media Links
  website?: string;
  twitter?: string;
  instagram?: string;
  linkedin?: string;
  youtube?: string;
  tiktok?: string;
  facebook?: string;
  createdAt?: string;
}

// Auth State
export interface AuthState {
  user: User | null;
  loading: boolean;
  isAuthenticated: boolean;
  error: string | null;
}

// Auth Context Type
export interface AuthContextType extends AuthState {
  login: (email: string, password: string, rememberMe?: boolean) => Promise<AuthResponse>;
  signup: (data: SignupData) => Promise<AuthResponse>;
  logout: () => Promise<void>;
  googleLogin: (credential: string) => Promise<AuthResponse>;
  /** Finishes GitHub sign-in from the callback page (state checked by the server's cookie). */
  githubLogin: (code: string, state: string) => Promise<AuthResponse>;
  /** Finishes Google sign-in from our own button's callback page (state and nonce checked by the server). */
  googleCodeLogin: (code: string, state: string) => Promise<AuthResponse>;
  ssoLogin: (code: string, state: string) => Promise<AuthResponse>;
  forgotPassword: (email: string) => Promise<AuthResponse>;
  resetPassword: (token: string, password: string) => Promise<AuthResponse>;
  refreshUser: () => Promise<void>;
  updateUser: (userData: Partial<User>) => void;
  clearError: () => void;
}

// Request/Response Types
export interface SignupData {
  name: string;
  email: string;
  password: string;
  useCase?: string;
  teamSize?: string;
  /** Same-site page to land on after the verification link (kept with the token). */
  redirect?: string;
}

export interface AuthResponse {
  success: boolean;
  message?: string;
  /** Right password, address not verified yet: offer a new link. */
  unverified?: boolean;
  /** Why a link failed ('expired', 'invalid'). */
  code?: string;
  /** The first step passed; the browser is on its way to the code page (app/signin/two-step). */
  twoStep?: boolean;
}

// Action Types
export enum AuthActionType {
  SET_USER = 'SET_USER',
  SET_LOADING = 'SET_LOADING',
  SET_ERROR = 'SET_ERROR',
  CLEAR_ERROR = 'CLEAR_ERROR',
  LOGOUT = 'LOGOUT',
}

// Action Interfaces
export interface SetUserAction {
  type: AuthActionType.SET_USER;
  payload: User | null;
}

export interface SetLoadingAction {
  type: AuthActionType.SET_LOADING;
  payload: boolean;
}

export interface SetErrorAction {
  type: AuthActionType.SET_ERROR;
  payload: string;
}

export interface ClearErrorAction {
  type: AuthActionType.CLEAR_ERROR;
}

export interface LogoutAction {
  type: AuthActionType.LOGOUT;
}

// Union Type for all actions
export type AuthAction =
  | SetUserAction
  | SetLoadingAction
  | SetErrorAction
  | ClearErrorAction
  | LogoutAction;
