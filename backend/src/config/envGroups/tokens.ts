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
  /** Signs guest booking links (reschedule, cancel, release; services/guestBooking/tokens.ts). Empty = derived from JWT_SECRET, so rotating JWT_SECRET then breaks links already emailed; set a random 32+ byte value. */
  BOOKING_TOKEN_SECRET: string;
}

export const tokensEnv: TokensEnv = {
  JWT_SECRET: required('JWT_SECRET'),
  JWT_REFRESH_SECRET: required('JWT_REFRESH_SECRET'),
  JWT_EXPIRE: optional('JWT_EXPIRE', '15m'),
  JWT_REFRESH_EXPIRE: optional('JWT_REFRESH_EXPIRE', '30d'),
  BOOKING_TOKEN_SECRET: optional('BOOKING_TOKEN_SECRET', ''),
};
