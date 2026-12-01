import { Router, type Request, type RequestHandler, type Response } from 'express';
import { apiKeyAuth, requireScope } from '../middleware/apiKeyAuth';
import { idempotency } from '../middleware/idempotency';
import { sendError } from '../services/publicApi/errors';
import { OPENAPI } from '../services/publicApi/openapi';
import type { ApiScope } from '../utils/apiKeyRules';
import * as c from '../controllers/publicApiController';

/**
 * The public, versioned API: /api/v1 (docs: frontend /developers, spec:
 * GET /api/v1/openapi.json, services/publicApi/openapi.ts). Separate from the
 * app's own /api routes: API keys only, its own error shape, cursor
 * pagination, Idempotency-Key on POSTs, per-key rate limits. Every route is
 * listed in V1_ROUTES with the scope it needs; the check
 * services/publicApi/__checks__/openapi-routes.check.ts fails when a route
 * and the spec disagree.
 */

/** `secretFields`: answer fields shown once (never kept for an Idempotency-Key replay; utils/idempotencyRedact.ts). */
export interface V1Route {
  method: 'get' | 'post' | 'delete'; path: string; scope: ApiScope | null; handler: RequestHandler; idempotencyRequired?: boolean; secretFields?: readonly string[];
}

export const V1_ROUTES: readonly V1Route[] = [
  { method: 'get', path: '/me', scope: null, handler: c.getMe },
  { method: 'get', path: '/shows', scope: 'shows:read', handler: c.getShows },
  { method: 'get', path: '/shows/:id', scope: 'shows:read', handler: c.getShow },
  { method: 'get', path: '/sessions', scope: 'sessions:read', handler: c.getSessions },
  { method: 'get', path: '/sessions/:id', scope: 'sessions:read', handler: c.getSession },
  { method: 'get', path: '/recordings', scope: 'recordings:read', handler: c.getRecordings },
  { method: 'get', path: '/recordings/:id', scope: 'recordings:read', handler: c.getRecording },
  { method: 'get', path: '/recordings/:id/files', scope: 'recordings:read', handler: c.getRecordingFiles },
  { method: 'get', path: '/recordings/:id/transcript', scope: 'transcripts:read', handler: c.getRecordingTranscript },
  { method: 'get', path: '/clips', scope: 'clips:read', handler: c.getClips },
  { method: 'get', path: '/clips/:id', scope: 'clips:read', handler: c.getClip },
  { method: 'get', path: '/posts', scope: 'posts:read', handler: c.getPosts },
  { method: 'get', path: '/posts/:id', scope: 'posts:read', handler: c.getPost },
  { method: 'post', path: '/posts', scope: 'posts:write', handler: c.postPost, idempotencyRequired: true },
  { method: 'get', path: '/webhook_endpoints', scope: 'webhooks:manage', handler: c.getWebhookEndpoints },
  { method: 'post', path: '/webhook_endpoints', scope: 'webhooks:manage', handler: c.postWebhookEndpoint, secretFields: ['secret'] },
  { method: 'delete', path: '/webhook_endpoints/:id', scope: 'webhooks:manage', handler: c.deleteWebhookEndpoint },
];

const router = Router();

// Public: the spec itself (no key), so tools can read it.
router.get('/openapi.json', (_req: Request, res: Response) => { res.json(OPENAPI); });

router.use(apiKeyAuth);
for (const r of V1_ROUTES) {
  const chain: RequestHandler[] = [];
  if (r.scope) chain.push(requireScope(r.scope));
  if (r.method === 'post') chain.push(idempotency({ required: Boolean(r.idempotencyRequired), secretFields: r.secretFields ?? [] }));
  router[r.method](r.path, ...chain, r.handler);
}

router.use((req: Request, res: Response) => { sendError(req, res, 404, 'unknown_route', `No ${req.method} ${req.baseUrl}${req.path} in API v1. See /api/v1/openapi.json.`); });

export default router;
