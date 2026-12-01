import type { Request, RequestHandler, Response } from 'express';
import { apiContext, type ApiContext } from '../middleware/apiKeyAuth';
import { sendCaught, sendError } from '../services/publicApi/errors';
import * as reads from '../services/publicApi/reads';
import { createPostFromClip, type CreatePostInput } from '../services/publicApi/createPost';
import { createEndpoint, listEndpoints, removeEndpoint, type Actor } from '../services/developer/webhookEndpoints';
import { loadWorkspace } from '../services/workspaceAccess';
import { logger } from '../utils/logger';

/**
 * The public API (/api/v1, routes/v1Routes.ts). Thin: each handler names the
 * key's workspace and hands over to services/publicApi; errors come back in
 * the public shape (services/publicApi/errors.ts).
 */

type Handler = (ctx: ApiContext, req: Request) => Promise<{ status?: number; body: unknown }>;

function handle(fn: Handler): RequestHandler {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      const out = await fn(apiContext(res), req);
      res.status(out.status ?? 200).json(out.body);
    } catch (error) {
      if (sendCaught(req, res, error)) return;
      logger.error('Public API request failed', error as Error);
      sendError(req, res, 500, 'internal_error', 'Something went wrong on our side. Try again.');
    }
  };
}

const ok = (body: unknown) => ({ body });
const q = (req: Request) => req.query as Record<string, unknown>;

export const getMe = handle(async (c) => {
  const ws = await loadWorkspace(c.workspaceId);
  return ok({ object: 'api_key', id: String(c.keyId), workspace: { id: String(c.workspaceId), name: ws?.name ?? '' }, scopes: c.scopes, role: c.role });
});

export const getShows = handle(async (c, req) => ok(await reads.listShows(c.workspaceId, q(req))));
export const getShow = handle(async (c, req) => ok(await reads.getShow(c.workspaceId, req.params.id)));
export const getSessions = handle(async (c, req) => ok(await reads.listSessions(c.workspaceId, q(req))));
export const getSession = handle(async (c, req) => ok(await reads.getSession(c.workspaceId, req.params.id)));
export const getRecordings = handle(async (c, req) => ok(await reads.listRecordings(c.workspaceId, q(req))));
export const getRecording = handle(async (c, req) => ok(await reads.getRecording(c.workspaceId, req.params.id)));
export const getRecordingFiles = handle(async (c, req) => ok(await reads.recordingFiles(c.workspaceId, req.params.id)));
export const getRecordingTranscript = handle(async (c, req) => ok(await reads.getTranscript(c.workspaceId, req.params.id)));
export const getClips = handle(async (c, req) => ok(await reads.listClips(c.workspaceId, q(req))));
export const getClip = handle(async (c, req) => ok(await reads.getClip(c.workspaceId, req.params.id)));
export const getPosts = handle(async (c, req) => ok(await reads.listPosts(c.workspaceId, q(req))));
export const getPost = handle(async (c, req) => ok(await reads.getPost(c.workspaceId, req.params.id)));

export const postPost = handle(async (c, req) => {
  const idem = String(req.headers['idempotency-key'] ?? '');
  const post = await createPostFromClip({ wsId: c.workspaceId, makerId: c.makerId, keyId: String(c.keyId) }, (req.body ?? {}) as CreatePostInput, idem);
  return { status: 201, body: post };
});

const actorOf = (c: ApiContext): Actor => ({ userId: c.makerId, wsId: c.workspaceId, role: c.makerRole });

const endpointOut = (e: { id: string; url: string; description: string; events: string[]; enabled: boolean; disabledReason: string | null; createdAt: string }) => ({
  id: e.id, object: 'webhook_endpoint', url: e.url, description: e.description, events: e.events, enabled: e.enabled, disabled_reason: e.disabledReason, created_at: e.createdAt,
});

export const getWebhookEndpoints = handle(async (c) => {
  const rows = await listEndpoints(actorOf(c));
  return ok({ object: 'list', data: rows.map(endpointOut), has_more: false, next_cursor: null });
});

export const postWebhookEndpoint = handle(async (c, req) => {
  const made = await createEndpoint(actorOf(c), req.body);
  return { status: 201, body: { ...endpointOut(made.endpoint), secret: made.secret, secret_shown: true } };
});

export const deleteWebhookEndpoint = handle(async (c, req) => {
  await removeEndpoint(actorOf(c), req.params.id);
  return ok({ id: req.params.id, object: 'webhook_endpoint', deleted: true });
});
