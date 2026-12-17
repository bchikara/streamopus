import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { logger } from '../utils/logger';
import { publicUser, TWO_STEP_ANSWER } from '../services/twoStep/gate';
import { WorkspaceError } from '../services/workspaceMembers';
import {
  addDomain, removeConnection, removeDomain, saveConnection, setEnabled, setRequired, ssoContext, ssoView, verifyDomain, type SsoCtx,
} from '../services/sso/admin';
import { finishSso, SsoError, startSso, startSsoTest } from '../services/sso/signIn';
import { consumeAcs, spMetadata } from '../services/sso/saml';
import { refreshSamlMetadata, saveSamlConnection } from '../services/sso/samlAdmin';
import { revokeScimToken, rotateScimToken, scimView } from '../services/scim/tokens';

/**
 * Workspace single sign-on over REST (adv-sso).
 *   POST /api/auth/sso/start {email, redirect?, remember?}  -> {url} (public)
 *   POST /api/auth/sso/callback {code, state}               -> a sign-in, two-step, or a test result (public)
 *   GET|PUT|DELETE /api/workspaces/:id/sso                   settings (owners and admins read; the owner changes)
 *   POST /api/workspaces/:id/sso/test                        -> {url}: the owner's test sign-in
 *   POST /api/workspaces/:id/sso/enabled {on}
 *   POST /api/workspaces/:id/sso/domains {domain}
 *   POST /api/workspaces/:id/sso/domains/:domainId/verify
 *   PATCH /api/workspaces/:id/sso/domains/:domainId {requireSso}
 *   DELETE /api/workspaces/:id/sso/domains/:domainId
 *   POST /api/workspaces/:id/sso/saml/refresh                reads the IdP metadata address again
 *   GET /api/workspaces/:id/scim, POST|DELETE .../scim/token  SCIM token (owner; shown once)
 *   GET /api/auth/sso/saml/:workspaceId/metadata             SP metadata (public)
 *   POST /api/auth/sso/saml/:workspaceId/acs                 the IdP's response -> redirect to /sso/callback
 */

const me = (req: Request): string => String(req.user?.userId);

function failed(res: Response, error: unknown, what: string): void {
  if (error instanceof SsoError || error instanceof WorkspaceError) {
    res.status(error.status).json({ success: false, message: error.message, ...(error.code ? { code: error.code } : {}) });
    return;
  }
  logger.error(`SSO ${what} failed`, error as Error);
  res.status(500).json({ success: false, message: 'Single sign-on did not work. Try again.' });
}

export const postSsoStart = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, url: await startSso(res, (req.body ?? {}) as Record<string, unknown>) });
  } catch (error) { failed(res, error, 'start'); }
};

export const postSsoCallback = async (req: Request, res: Response): Promise<void> => {
  try {
    const r = await finishSso(req, res, (req.body ?? {}) as Record<string, unknown>);
    if (r.kind === 'test') { res.json({ success: true, test: true, email: r.email }); return; }
    if (r.gate.kind === 'two-step') { res.json(TWO_STEP_ANSWER); return; }
    if (r.gate.kind !== 'signed-in') { res.status(403).json({ success: false, message: 'Sign-in refused.' }); return; }
    res.json({ success: true, message: 'Signed in with single sign-on', data: { accessToken: r.gate.accessToken, user: publicUser(r.user), redirect: r.redirect } });
  } catch (error) { failed(res, error, 'callback'); }
};

type Action = (ctx: SsoCtx, req: Request) => Promise<unknown>;

/** Runs an SSO settings action after the role check (owners and admins read, only the owner writes). */
const admin = (what: string, write: boolean, action: Action) => async (req: Request, res: Response): Promise<void> => {
  try {
    const ctx = await ssoContext(req.params.id, me(req), write);
    res.json({ success: true, sso: await action(ctx, req) });
  } catch (error) { failed(res, error, what); }
};

export const getSso = admin('read', false, (ctx) => ssoView(ctx));
export const putSso = admin('save', true, (ctx, req) => ((req.body as { protocol?: unknown } | undefined)?.protocol === 'saml' ? saveSamlConnection(ctx, me(req), req.body) : saveConnection(ctx, me(req), req.body)));
export const postSamlRefresh = admin('refresh metadata', true, (ctx, req) => refreshSamlMetadata(ctx, me(req)));

/** SCIM token: owners and admins see whether one exists; only the owner makes, rotates or revokes it. */
const scimAdmin = (what: string, write: boolean, action: Action) => async (req: Request, res: Response): Promise<void> => {
  try {
    const ctx = await ssoContext(req.params.id, me(req), write);
    res.json({ success: true, scim: await action(ctx, req) });
  } catch (error) { failed(res, error, what); }
};

export const getScim = scimAdmin('scim read', false, (ctx) => scimView(ctx));
export const postScimToken = scimAdmin('scim token', true, (ctx, req) => rotateScimToken(ctx, me(req)));
export const deleteScimToken = scimAdmin('scim revoke', true, (ctx, req) => revokeScimToken(ctx, me(req)));

export const getSamlMetadata = async (req: Request, res: Response): Promise<void> => {
  try {
    const xml = await spMetadata(String(req.params.workspaceId));
    if (!xml) { res.status(404).type('text/plain').send('No SAML connection here.'); return; }
    res.type('application/samlmetadata+xml').send(xml);
  } catch (error) { failed(res, error, 'metadata'); }
};

export const postSamlAcs = async (req: Request, res: Response): Promise<void> => {
  res.setHeader('Cache-Control', 'no-store');
  res.redirect(303, await consumeAcs(req, res, String(req.params.workspaceId)));
};
export const deleteSso = admin('remove', true, (ctx, req) => removeConnection(ctx, me(req)));
export const postSsoEnabled = admin('switch', true, (ctx, req) => setEnabled(ctx, me(req), (req.body as { on?: unknown } | undefined)?.on));
export const postSsoDomain = admin('add domain', true, (ctx, req) => addDomain(ctx, me(req), (req.body as { domain?: unknown } | undefined)?.domain));
export const postSsoVerify = admin('verify domain', true, (ctx, req) => verifyDomain(ctx, me(req), String(req.params.domainId)));
export const patchSsoDomain = admin('require', true, (ctx, req) => setRequired(ctx, me(req), String(req.params.domainId), (req.body as { requireSso?: unknown } | undefined)?.requireSso));
export const deleteSsoDomain = admin('remove domain', true, (ctx, req) => removeDomain(ctx, me(req), String(req.params.domainId)));

export const postSsoTest = async (req: Request, res: Response): Promise<void> => {
  try {
    const ctx = await ssoContext(req.params.id, me(req), true);
    res.json({ success: true, url: await startSsoTest(res, ctx.ws._id as mongoose.Types.ObjectId, me(req)) });
  } catch (error) { failed(res, error, 'test'); }
};
