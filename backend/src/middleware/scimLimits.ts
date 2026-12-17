import expressRateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { RedisRateLimitStore } from './rateLimitStore';
import { SCIM_TOKEN_CHANGES_PER_HOUR } from '../config/ssoLimits';

/**
 * Limits for the SCIM token settings (adv-sso). The SCIM API itself is
 * limited per token and per address in services/scim/tokens.ts scimAuth
 * (numbers in config/ssoLimits.ts). Same Redis store as every limiter.
 */

const who = (req: { user?: { userId?: string }; ip?: string }): string => req.user?.userId ?? ipKeyGenerator(req.ip ?? 'unknown');

/** Making, rotating or revoking the SCIM token. */
export const scimTokenLimiter = expressRateLimit({
  windowMs: 60 * 60 * 1000, limit: SCIM_TOKEN_CHANGES_PER_HOUR, standardHeaders: 'draft-7', legacyHeaders: false,
  store: new RedisRateLimitStore('scim-token'), passOnStoreError: true,
  keyGenerator: (req) => `scim-token:${who(req)}`,
  message: { success: false, code: 'slow-down', message: 'That is a lot of token changes in an hour. Try again later.' },
});
