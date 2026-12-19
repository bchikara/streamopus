import { PURPOSE_SCOPES } from '../oauth';
import type { PublishPlatform } from '../types';
import { apiDenied, policyReply, refreshDenied, transientReply } from './fakeFaults';
import { authFault, clearAuthFault, kill, mint, reply, scopeOfCode, startFault, takeRefreshLife, tokenOk, useCode, type Req } from './fakeState';

/**
 * The OAuth token endpoints of YouTube (Google), TikTok, LinkedIn and X in
 * one place (Meta's lives in fakeMeta.ts): authorization_code and
 * refresh_token grants, revoke, and the bearer check every API call makes.
 */

export const ACCESS_TTL_SEC = 3600;
export const TIKTOK_OPEN_ID = 'stub-tiktok-open-id-0001';
const YEAR_SEC = 365 * 86_400;

/** Scope strings as each platform writes them: comma separated for TikTok and LinkedIn, space for the rest. */
function scopeFor(p: PublishPlatform, code: string): string {
  const asked = scopeOfCode(code);
  const sep = p === 'tiktok' || p === 'linkedin' ? ',' : ' ';
  if (asked) return asked.split(/[ ,]+/).filter(Boolean).join(sep);
  const all = Object.values(PURPOSE_SCOPES[p]).flatMap((s) => s ?? []);
  return [...new Set(all)].join(sep);
}

function codeGrant(p: PublishPlatform, req: Req): Response {
  const code = req.form.get('code') ?? '';
  if (!useCode(code)) return reply(400, { error: 'invalid_grant', error_description: 'The authorization code is invalid or was already used.' });
  clearAuthFault(p);
  const life = takeRefreshLife(p);
  const body: Record<string, unknown> = {
    access_token: mint(p, 'at'), refresh_token: mint(p, 'rt'), expires_in: ACCESS_TTL_SEC, token_type: 'Bearer', scope: scopeFor(p, code),
  };
  if (p === 'tiktok') Object.assign(body, { open_id: TIKTOK_OPEN_ID, refresh_expires_in: life ?? YEAR_SEC });
  if (p === 'linkedin') body.refresh_token_expires_in = life ?? YEAR_SEC;
  return reply(200, body);
}

function refreshGrant(p: PublishPlatform, req: Req): Response {
  const fault = authFault(p);
  if (fault) return refreshDenied(p, fault);
  const old = req.form.get('refresh_token') ?? '';
  if (!tokenOk(p, old)) return refreshDenied(p, 'expired');
  const life = takeRefreshLife(p);
  const body: Record<string, unknown> = { access_token: mint(p, 'at'), expires_in: ACCESS_TTL_SEC, token_type: 'Bearer' };
  if (p === 'tiktok') Object.assign(body, { open_id: TIKTOK_OPEN_ID, refresh_token: mint(p, 'rt'), refresh_expires_in: life ?? YEAR_SEC });
  if (p === 'linkedin') Object.assign(body, { refresh_token: old, ...(life !== undefined ? { refresh_token_expires_in: life } : {}) });
  if (p === 'x') {
    // X rotates: the old refresh token stops working.
    kill(old);
    body.refresh_token = mint(p, 'rt');
  }
  return reply(200, body);
}

/** POST to a platform's token address. */
export function tokenEndpoint(p: PublishPlatform, req: Req): Response {
  const grant = req.form.get('grant_type');
  if (grant === 'authorization_code') return codeGrant(p, req);
  if (grant === 'refresh_token') return refreshGrant(p, req);
  return reply(400, { error: 'unsupported_grant_type', error_description: `grant_type ${grant ?? '(none)'} is not supported` });
}

/** POST to a platform's revoke address: the token stops working. */
export function revokeEndpoint(p: PublishPlatform, req: Req): Response {
  kill(req.form.get('token') ?? '');
  return reply(200, p === 'x' ? { revoked: true } : {});
}

/** Null when the call's bearer token works; else the platform's 401. */
export function guard(p: PublishPlatform, req: Req): Response | null {
  const fault = authFault(p);
  if (fault) return apiDenied(p, fault);
  return tokenOk(p, req.bearer) ? null : apiDenied(p, 'expired');
}

/** Null when the publish-start call may go on; else the transient or policy answer. */
export function startGuard(p: PublishPlatform): Response | null {
  const f = startFault(p);
  if (f === 'transient') return transientReply(p);
  if (f === 'policy') return policyReply(p);
  return null;
}

