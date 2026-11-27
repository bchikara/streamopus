import { open, seal } from '../../utils/secretBox';
import type { SocialConfig } from './config';
import { needsRefresh, refreshTokens } from './oauth';
import { SocialError, type Http, type SocialPlatform, type TokenSet } from './types';

/**
 * Stored tokens: sealed on the way in (AES-256-GCM, utils/secretBox
 * 'platform-tokens'), opened only to call the platform, refreshed when under
 * five minutes are left or when the platform says the access token stopped
 * working. A refresh the platform refuses marks the account "reconnect".
 */

export interface SealedTokens {
  accessSealed: string;
  refreshSealed?: string;
  expiresAt: Date;
  refreshExpiresAt?: Date;
  scopes: string[];
}

export function sealTokens(t: TokenSet): SealedTokens {
  return {
    accessSealed: seal(t.accessToken, 'platform-tokens'),
    refreshSealed: t.refreshToken ? seal(t.refreshToken, 'platform-tokens') : undefined,
    expiresAt: t.expiresAt,
    refreshExpiresAt: t.refreshExpiresAt,
    scopes: t.scopes,
  };
}

export const openToken = (sealed: string): string => open(sealed, 'platform-tokens');

export interface TokenHolder extends SealedTokens { platform: SocialPlatform }

export interface TokenDeps {
  http: Http;
  cfg: SocialConfig;
  /** Stores refreshed tokens on the account. */
  save: (t: SealedTokens) => Promise<void>;
  /** The platform refused the refresh: the person must reconnect. */
  lost: (message: string) => Promise<void>;
  now?: () => number;
}

/** A working access token, refreshed first when it is about to run out (or `force`). */
export async function accessToken(acc: TokenHolder, deps: TokenDeps, force = false): Promise<string> {
  const now = deps.now?.() ?? Date.now();
  if (!force && !needsRefresh(acc.expiresAt, now)) return openToken(acc.accessSealed);
  if (!acc.refreshSealed) {
    if (!force && acc.expiresAt.getTime() > now) return openToken(acc.accessSealed);
    const msg = 'Cue no longer has access to this account. Reconnect it in Settings > Connected accounts.';
    await deps.lost(msg);
    throw new SocialError('reconnect', msg);
  }
  try {
    const fresh = await refreshTokens(deps.http, acc.platform, deps.cfg[acc.platform], openToken(acc.refreshSealed), now);
    const sealed = sealTokens(fresh);
    Object.assign(acc, sealed);
    await deps.save(sealed);
    return fresh.accessToken;
  } catch (error) {
    if (error instanceof SocialError && error.kind === 'reconnect') await deps.lost(error.message);
    throw error;
  }
}

/**
 * Runs a platform call with a working token; when the platform answers that
 * the token stopped working (auth), refreshes once and runs it again.
 */
export async function withToken<T>(acc: TokenHolder, deps: TokenDeps, run: (token: string) => Promise<T>): Promise<T> {
  try {
    return await run(await accessToken(acc, deps));
  } catch (error) {
    if (!(error instanceof SocialError) || error.kind !== 'auth') throw error;
    return run(await accessToken(acc, deps, true));
  }
}
