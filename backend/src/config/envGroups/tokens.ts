import './mode';
import { optional, required } from '../envReaders';

/** Sign-in tokens. One part of config/env.ts (the DEPLOY.md table group of the same name). */
export interface TokensEnv {
  /** Signs sign-in tokens (and keys the monitoring hashes). Random, 32+ bytes, never reused. */
  JWT_SECRET: string;
  /** Still required although unused since rotating refresh tokens; set a random value. */
  JWT_REFRESH_SECRET: string;
  /** Access token lifetime. */
  JWT_EXPIRE: string;
  /** Refresh token lifetime. */
  JWT_REFRESH_EXPIRE: string;
}

export const tokensEnv: TokensEnv = {
  JWT_SECRET: required('JWT_SECRET'),
  JWT_REFRESH_SECRET: required('JWT_REFRESH_SECRET'),
  JWT_EXPIRE: optional('JWT_EXPIRE', '15m'),
  JWT_REFRESH_EXPIRE: optional('JWT_REFRESH_EXPIRE', '30d'),
};
