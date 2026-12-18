import type { Request, RequestHandler, Response } from 'express';
import { createKey, DeveloperError, listKeys, revokeKey, rollKey } from '../services/developer/apiKeys';
import {
  createEndpoint, listDeliveries, listEndpoints, removeEndpoint, resendDelivery, rollSecret, sendTest, updateEndpoint, type Actor,
} from '../services/developer/webhookEndpoints';
import { currentWorkspace } from '../services/workspaceAccess';
import { can } from '../utils/workspaceRoles';
import { API_SCOPES, DEFAULT_EXPIRY_DAYS, EXPIRY_DAYS } from '../utils/apiKeyRules';
import { WEBHOOK_EVENTS } from '../utils/webhookRules';
import { logger } from '../utils/logger';

/**
 * Settings > Developer (the app's own REST, signed in): API keys and webhook
 * endpoints of the current workspace.
 *
 * GET    /api/developer/keys                       -> {workspace, role, canWorkspaceKeys, canWrite, keys, scopes, expiryDays}
 * POST   /api/developer/keys                       {name, kind, scopes, expiresInDays|'never'} -> {key, secret} (secret once)
 * DELETE /api/developer/keys/:id                   revoke
 * POST   /api/developer/keys/:id/roll              -> {key, secret, replaced} (maker only; the old key stops at once)
 * GET    /api/developer/webhooks                   -> {canManage, events, endpoints}
 * POST   /api/developer/webhooks                   {url, events, description?} -> {endpoint, secret} (secret once)
 * PATCH  /api/developer/webhooks/:id               {url?, events?, description?, enabled?}
 * DELETE /api/developer/webhooks/:id
 * POST   /api/developer/webhooks/:id/roll-secret   -> {endpoint, secret}
 * POST   /api/developer/webhooks/:id/test          -> {delivery}
 * GET    /api/developer/webhooks/:id/deliveries    -> {deliveries} (each with its payload)
 * POST   /api/developer/webhooks/:id/deliveries/:deliveryId/resend -> {delivery} (same event id, one more attempt)
 */

const userIdOf = (req: Request): string => String(req.user?.userId);

function handle(what: string, fn: (req: Request) => Promise<unknown>, status = 200): RequestHandler {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      const body = await fn(req);
      res.status(status).json({ success: true, ...(body as Record<string, unknown>) });
    } catch (error) {
      if (error instanceof DeveloperError) { res.status(error.status).json({ success: false, code: error.code, message: error.message }); return; }
      logger.error(`Developer settings: ${what} failed`, error as Error);
      res.status(500).json({ success: false, message: `Could not ${what}. Try again.` });
    }
  };
}

async function actor(req: Request): Promise<Actor> {
  const { ws, role } = await currentWorkspace(userIdOf(req));
  return { userId: userIdOf(req), wsId: ws._id, role };
}

export const getKeys = handle('load API keys', async (req) => ({ ...(await listKeys(userIdOf(req))), scopes: API_SCOPES, expiryDays: EXPIRY_DAYS, defaultExpiryDays: DEFAULT_EXPIRY_DAYS }));
export const postKey = handle('make the key', async (req) => createKey(userIdOf(req), req.body, Date.now(), { family: req.user?.family }), 201);
export const postRollKey = handle('roll the key', async (req) => rollKey(userIdOf(req), req.params.id, Date.now(), { family: req.user?.family }), 201);
export const deleteKey = handle('revoke the key', async (req) => { await revokeKey(userIdOf(req), req.params.id); return {}; });

export const getWebhooks = handle('load webhooks', async (req) => {
  const a = await actor(req);
  const manage = can(a.role, 'members');
  return { canManage: manage, events: WEBHOOK_EVENTS, endpoints: manage ? await listEndpoints(a) : [] };
});
export const postWebhook = handle('add the endpoint', async (req) => createEndpoint(await actor(req), req.body), 201);
export const patchWebhook = handle('save the endpoint', async (req) => ({ endpoint: await updateEndpoint(await actor(req), req.params.id, req.body) }));
export const deleteWebhook = handle('remove the endpoint', async (req) => { await removeEndpoint(await actor(req), req.params.id); return {}; });
export const postRollSecret = handle('make a new secret', async (req) => rollSecret(await actor(req), req.params.id));
export const postTest = handle('send the test event', async (req) => ({ delivery: await sendTest(await actor(req), req.params.id) }));
export const getDeliveries = handle('load deliveries', async (req) => ({ deliveries: await listDeliveries(await actor(req), req.params.id) }));
export const postResend = handle('resend the event', async (req) => ({ delivery: await resendDelivery(await actor(req), req.params.id, req.params.deliveryId) }), 202);
