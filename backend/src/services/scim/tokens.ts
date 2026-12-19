import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { SCIM_BAD_TOKEN_PER_15_MIN, SCIM_PER_MINUTE } from '../../config/ssoLimits';
import { env } from '../../config/env';
import { ScimToken, ScimUser } from '../../models/Scim';
import { SsoDomain } from '../../models/Sso';
import { redisWindowHit } from '../../middleware/rateLimitStore';
import { logger } from '../../utils/logger';
import { looksLikeScimToken, newScimToken, scimError, scimTokenHash, SCIM_TOKEN_PREFIX } from '../../utils/scimRules';
import { auditInWorkspace } from '../audit/auditLog';
import { ownerSuspended } from '../trust/holds';
import { loadWorkspace, isPersonal } from '../workspaceAccess';
import type { SsoCtx } from '../sso/admin';
import { WorkspaceError } from '../workspaceMembers';

/**
 * The SCIM bearer token (adv-sso). One per team workspace, made and rotated
 * only by the owner after confirming their password (routes: requireSudo),
 * shown once; only its SHA-256 and first characters are stored. It works
 * while the person who made it is still the workspace owner and not
 * suspended (a new owner makes a new one). Each request is limited per
 * token; wrong tokens per address. Every SCIM change is an audit line
 * (services/scim/deprovision.ts, users.ts, groups.ts).
 */

type Id = mongoose.Types.ObjectId;
export interface ScimCtx { workspaceId: Id; tokenId: Id }

export const scimBaseUrl = (): string => `${env.PUBLIC_API_URL || 'https://localhost:8000'}/scim/v2`;

export async function scimView(ctx: SsoCtx) {
  const [t, users, active, verified] = await Promise.all([
    ScimToken.findOne({ workspaceId: ctx.ws._id }).lean<{ prefix: string; createdAt: Date; lastUsedAt?: Date | null }>(),
    ScimUser.countDocuments({ workspaceId: ctx.ws._id, deletedAt: null }),
    ScimUser.countDocuments({ workspaceId: ctx.ws._id, deletedAt: null, active: true }),
    SsoDomain.exists({ workspaceId: ctx.ws._id, verifiedAt: { $type: 'date' } }),
  ]);
  return {
    canEdit: ctx.isOwner, baseUrl: scimBaseUrl(), hasVerifiedDomain: Boolean(verified),
    token: t ? { prefix: t.prefix, createdAt: t.createdAt.toISOString(), lastUsedAt: t.lastUsedAt?.toISOString() ?? null } : null,
    users: { total: users, active },
  };
}

/** Makes (or replaces) the token. Returns it once with the view. */
export async function rotateScimToken(ctx: SsoCtx, userId: string) {
  if (!(await SsoDomain.exists({ workspaceId: ctx.ws._id, verifiedAt: { $type: 'date' } }))) throw new WorkspaceError(409, 'Verify a domain first: SCIM can only manage people on your verified domains.', 'domain-first');
  const token = newScimToken();
  // The old token stops before the new one exists; two rotations at once collide on the unique workspace index.
  const had = await ScimToken.findOneAndDelete({ workspaceId: ctx.ws._id });
  try {
    await ScimToken.create({ workspaceId: ctx.ws._id, hash: scimTokenHash(token), prefix: token.slice(0, SCIM_TOKEN_PREFIX.length + 4), createdBy: new mongoose.Types.ObjectId(userId) });
  } catch (e) {
    if ((e as { code?: number }).code === 11000) throw new WorkspaceError(409, 'Another change to the SCIM token just happened. Reload and try again.', 'conflict');
    throw e;
  }
  auditInWorkspace(userId, ctx.ws._id, had ? 'scim.token_rotated' : 'scim.token_created', { kind: 'sso', id: String(ctx.ws._id), name: 'SCIM provisioning' });
  return { ...(await scimView(ctx)), secret: token };
}

export async function revokeScimToken(ctx: SsoCtx, userId: string) {
  const r = await ScimToken.deleteOne({ workspaceId: ctx.ws._id });
  if (r.deletedCount) auditInWorkspace(userId, ctx.ws._id, 'scim.token_revoked', { kind: 'sso', id: String(ctx.ws._id), name: 'SCIM provisioning' });
  return scimView(ctx);
}

/** A workspace removed: its SCIM goes with it. */
export async function purgeScimOf(workspaceIds: Id[]): Promise<void> {
  if (!workspaceIds.length) return;
  await Promise.all([ScimToken.deleteMany({ workspaceId: { $in: workspaceIds } }), ScimUser.deleteMany({ workspaceId: { $in: workspaceIds } })]);
}

// ---- Request sign-in ------------------------------------------------------

const send = (res: Response, status: number, detail: string, scimType?: string): void => {
  res.status(status).type('application/scim+json').send(JSON.stringify(scimError(status, detail, scimType)));
};

async function hit(key: string, windowMs: number): Promise<{ count: number; ttlMs: number } | null> {
  try { return await redisWindowHit(key, windowMs); } catch (e) {
    logger.warn('SCIM rate limit store unavailable; request let through', { error: (e as Error).message });
    return null;
  }
}

async function badToken(req: Request, res: Response): Promise<void> {
  const h = await hit(`scim:bad:${req.ip ?? 'unknown'}`, 15 * 60_000);
  if (h && h.count > SCIM_BAD_TOKEN_PER_15_MIN) { res.setHeader('Retry-After', String(Math.ceil(h.ttlMs / 1000))); send(res, 429, 'Too many requests with a wrong token.'); return; }
  res.setHeader('WWW-Authenticate', 'Bearer realm="Cue SCIM"');
  send(res, 401, 'The SCIM token is missing or not valid. Make one in Settings > Single sign-on.');
}

interface TokenRow { _id: Id; workspaceId: Id; createdBy: Id; lastUsedAt?: Date | null }

/** Authorization: Bearer cue_scim_... -> res.locals.scim; nothing else (no cookies) signs a SCIM request in. */
export async function scimAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const m = /^Bearer\s+(\S+)$/.exec(req.headers.authorization ?? '');
    if (!m || !looksLikeScimToken(m[1])) { await badToken(req, res); return; }
    const row = await ScimToken.findOne({ hash: scimTokenHash(m[1]) }).lean<TokenRow>();
    const ws = row ? await loadWorkspace(row.workspaceId) : null;
    if (!row || !ws || isPersonal(ws) || String(ws.ownerId) !== String(row.createdBy)) { await badToken(req, res); return; }
    if (await ownerSuspended(row.createdBy)) { send(res, 403, 'The workspace owner\'s account is suspended.'); return; }
    const h = await hit(`scim:t:${String(row._id)}`, 60_000);
    if (h && h.count > SCIM_PER_MINUTE) { res.setHeader('Retry-After', String(Math.ceil(h.ttlMs / 1000))); send(res, 429, 'Too many SCIM requests. Slow down.'); return; }
    if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) void ScimToken.updateOne({ _id: row._id }, { $set: { lastUsedAt: new Date() } }).catch(() => undefined);
    res.locals.scim = { workspaceId: ws._id as Id, tokenId: row._id } satisfies ScimCtx;
    next();
  } catch (e) {
    logger.error('SCIM sign-in failed', e as Error);
    send(res, 500, 'Something went wrong on our side. Try again.');
  }
}

export const scimContext = (res: Response): ScimCtx => res.locals.scim as ScimCtx;
