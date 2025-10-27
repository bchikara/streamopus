import {
  User,
  AuthActionType,
  SetUserAction,
  SetLoadingAction,
  SetErrorAction,
  ClearErrorAction,
  LogoutAction,
} from './types';

// Action Creators
export const setUser = (user: User | null): SetUserAction => ({
  type: AuthActionType.SET_USER,
  payload: user,
});

export const setLoading = (loading: boolean): SetLoadingAction => ({
  type: AuthActionType.SET_LOADING,
  payload: loading,
});

export const setError = (error: string): SetErrorAction => ({
  type: AuthActionType.SET_ERROR,
  payload: error,
});

export const clearError = (): ClearErrorAction => ({
  type: AuthActionType.CLEAR_ERROR,
});

export const logoutAction = (): LogoutAction => ({
  type: AuthActionType.LOGOUT,
});
