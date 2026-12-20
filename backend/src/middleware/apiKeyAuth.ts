import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { ApiKey } from '../models/ApiKey';
import { loadWorkspace, workspaceRole } from '../services/workspaceAccess';
import { countryOf, effectiveRole, hashKey, keyFromHeader, keyState, scopeVerdict, shouldTouch, type ApiScope, type KeyRole } from '../utils/apiKeyRules';
import type { WorkspaceRole } from '../utils/workspaceRoles';
import { redisWindowHit } from './rateLimitStore';
import { sendError } from '../services/publicApi/errors';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { ownerSuspended } from '../services/trust/holds';
import { keyRefusedBySso, SSO_KEY_MESSAGE } from '../services/sso/apiKeyPolicy';
import { setRequestActor } from './requestOrigin';

/**
 * Sign-in for the public API (/api/v1): `Authorization: Bearer cue_live_...`
 * only. Sign-in cookies and app tokens are ignored here, so a page on
 * another site cannot use a person's browser session against it. The key is
 * looked up by its SHA-256; revoked, expired and orphaned keys (maker no
 * longer in the workspace) are refused. Each key has its own per-minute
 * limit with the standard RateLimit-* headers; wrong keys are limited per
 * address. The last use is written at most once a minute: time and country.
 */

type Id = mongoose.Types.ObjectId;

export interface ApiContext {
  keyId: Id;
  workspaceId: Id;
  makerId: string;
  makerRole: WorkspaceRole;
  role: KeyRole;
  scopes: string[];
}

const WINDOW_MS = 60_000;
const BAD_KEYS_PER_MIN = 30;

export function apiContext(res: Response): ApiContext {
  return res.locals.api as ApiContext;
}

/** Fixed one-minute window in Redis; null when Redis cannot answer (let through, as the app's limiters do). */
async function hit(key: string): Promise<{ count: number; ttlMs: number } | null> {
  try { return await redisWindowHit(key, WINDOW_MS); } catch (e) {
    logger.warn('API rate limit store unavailable; request let through', { error: (e as Error).message });
    return null;
  }
}

async function refuseBadKey(req: Request, res: Response, code: string, message: string): Promise<void> {
  const h = await hit(`api:bad:${req.ip ?? 'unknown'}`);
  if (h && h.count > BAD_KEYS_PER_MIN) {
    res.setHeader('Retry-After', String(Math.ceil(h.ttlMs / 1000)));
    sendError(req, res, 429, 'too_many_bad_keys', 'Too many requests with a wrong API key. Wait a minute.');
    return;
  }
  sendError(req, res, 401, code, message);
}

/** RateLimit-Limit / -Remaining / -Reset (IETF draft, seconds) on every answer; 429 with Retry-After past the limit. */
async function withinLimit(req: Request, res: Response, keyId: string): Promise<boolean> {
  const limit = env.API_RATE_PER_MIN;
  const h = await hit(`api:k:${keyId}`);
  if (!h) return true;
  const reset = Math.ceil(h.ttlMs / 1000);
  res.setHeader('RateLimit-Limit', String(limit));
  res.setHeader('RateLimit-Remaining', String(Math.max(0, limit - h.count)));
  res.setHeader('RateLimit-Reset', String(reset));
  if (h.count <= limit) return true;
  res.setHeader('Retry-After', String(reset));
  sendError(req, res, 429, 'rate_limited', `This key made more than ${limit} requests in a minute. Wait ${reset} seconds.`);
  return false;
}

function touch(keyId: Id, lastAt: Date | null | undefined, lastCountry: string | null | undefined, req: Request): void {
  const country = countryOf(req.headers[env.API_COUNTRY_HEADER]);
  const now = Date.now();
  if (!shouldTouch(lastAt, lastCountry, country, now)) return;
  void ApiKey.updateOne({ _id: keyId }, { $set: { lastUsedAt: new Date(now), ...(country ? { lastUsedCountry: country } : {}) } })
    .catch((e: Error) => logger.warn('API key last use not saved', { error: e.message }));
}

interface KeyRow { _id: Id; workspaceId: Id; createdBy: Id; scopes: string[]; role: KeyRole; revokedAt?: Date | null; expiresAt?: Date | null; lastUsedAt?: Date | null; lastUsedCountry?: string | null; sso?: boolean }

export async function apiKeyAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.headers.authorization;
    if (!header) { sendError(req, res, 401, 'missing_api_key', 'Send your API key as "Authorization: Bearer cue_live_...". Make one in Settings > Developer.'); return; }
    const key = keyFromHeader(header);
    if (!key) { await refuseBadKey(req, res, 'invalid_api_key', 'That is not a Cue API key.'); return; }
    const row = await ApiKey.findOne({ hash: hashKey(key) }).select('workspaceId createdBy scopes role revokedAt expiresAt lastUsedAt lastUsedCountry sso').lean<KeyRow>();
    if (!row) { await refuseBadKey(req, res, 'invalid_api_key', 'That API key is not valid.'); return; }
    const state = keyState(row, Date.now());
    if (state !== 'active') { sendError(req, res, 401, `${state}_api_key`, `That API key was ${state}. Make a new one in Settings > Developer.`); return; }
    const ws = await loadWorkspace(row.workspaceId);
    // The maker's role under the team rules: a maker shut out by "Require two-step" cannot act through a key either.
    const makerRole = ws ? await workspaceRole(ws, String(row.createdBy)) : null;
    const role = effectiveRole(row.role, makerRole);
    if (!ws || !makerRole || !role) { sendError(req, res, 401, 'inactive_api_key', 'The person who made this key is no longer in its workspace.'); return; }
    // A suspended maker's keys stop with the account (services/trust/suspension.ts); unsuspending brings them back.
    if (await ownerSuspended(row.createdBy)) { sendError(req, res, 403, 'account_suspended', 'The account that made this key is suspended.'); return; }
    // The maker's domain requires SSO and the key was not made from an SSO sign-in (services/sso/apiKeyPolicy.ts).
    if (await keyRefusedBySso(row.createdBy, row.sso)) { sendError(req, res, 403, 'sso_required', SSO_KEY_MESSAGE); return; }
    if (!(await withinLimit(req, res, String(row._id)))) return;
    touch(row._id, row.lastUsedAt, row.lastUsedCountry, req);
    res.locals.api = { keyId: row._id, workspaceId: ws._id, makerId: String(row.createdBy), makerRole, role, scopes: row.scopes } satisfies ApiContext;
    // Activity lines written for this request say an API key acted (agent-actor-audit).
    setRequestActor('api_key');
    next();
  } catch (error) {
    logger.error('API key check failed', error as Error);
    sendError(req, res, 500, 'internal_error', 'Something went wrong on our side. Try again.');
  }
}

/** The endpoint needs this scope; a read-only key never passes a write scope. */
export function requireScope(scope: ApiScope) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ctx = apiContext(res);
    const v = scopeVerdict(ctx.scopes, ctx.role, scope, ctx.makerRole);
    if (!v.ok) { sendError(req, res, v.status, v.code, v.message); return; }
    next();
  };
}
