import { AuthState, AuthAction, AuthActionType } from './types';

// Initial State
export const initialAuthState: AuthState = {
  user: null,
  loading: true,
  isAuthenticated: false,
  error: null,
};

// Reducer Function
export const authReducer = (state: AuthState, action: AuthAction): AuthState => {
  switch (action.type) {
    case AuthActionType.SET_USER:
      return {
        ...state,
        user: action.payload,
        isAuthenticated: !!action.payload,
        loading: false,
        error: null,
      };

    case AuthActionType.SET_LOADING:
      return {
        ...state,
        loading: action.payload,
      };

    case AuthActionType.SET_ERROR:
      return {
        ...state,
        error: action.payload,
        loading: false,
      };

    case AuthActionType.CLEAR_ERROR:
      return {
        ...state,
        error: null,
      };

    case AuthActionType.LOGOUT:
      return {
        ...initialAuthState,
        loading: false,
      };

    default:
      return state;
  }
};
