import crypto from 'node:crypto';

/**
 * One-time email links (verify address, reset password). The link carries a
 * random 256-bit token; the database keeps only its SHA-256, so someone who
 * reads the database (a backup, a leaked dump) cannot use a pending link to
 * take over an account. Same approach as the refresh tokens
 * (services/signInSession).
 */
export const newOneTimeToken = (): { token: string; hash: string } => {
  const token = crypto.randomBytes(32).toString('base64url');
  return { token, hash: hashOneTimeToken(token) };
};

export const hashOneTimeToken = (token: string): string => crypto.createHash('sha256').update(token).digest('hex');
