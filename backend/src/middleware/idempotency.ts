import { createHash } from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { ApiIdempotency } from '../models/ApiKey';
import { apiContext } from './apiKeyAuth';
import { sendError } from '../services/publicApi/errors';
import { logger } from '../utils/logger';
import { storableAnswer } from '../utils/idempotencyRedact';

/**
 * Idempotency-Key on POSTs (Stripe's rules): the first request with a key
 * runs and its answer is kept 24 hours; the same key again returns that
 * answer (`Idempotent-Replayed: true`) without acting twice; the same key
 * with a different request is refused (422); while the first is still
 * running a repeat gets 409. Server errors are not kept, so the client may
 * retry them. A secret in the answer (a webhook signing secret) is never
 * kept: the route names its secret fields and utils/idempotencyRedact.ts
 * replaces them (and masks any secret-looking string) before saving, so a
 * replay returns the same object with `secret: null, secret_shown: false`.
 *
 * Two owners of keys, never shared: an API key (`idempotency`, public API
 * /api/v1, its error shape) and a signed-in person (`internalIdempotency`,
 * the internal write routes the Ask Cue agent calls, agent-internal-idempotency;
 * optional there, so the browser's own requests are unchanged).
 */

const KEEP_MS = 24 * 3600_000;
const KEY_RE = /^[\x21-\x7E]{1,255}$/;

export const fingerprintOf = (method: string, path: string, body: unknown): string =>
  createHash('sha256').update(`${method} ${path}\n${JSON.stringify(body ?? null)}`).digest('hex');

type Send = (req: Request, res: Response, status: number, code: string, message: string) => void;
interface Owner { keyId: unknown; workspaceId?: unknown; scope: 'key' | 'user' }

/** Keeps only the storable form of the answer: the raw body (and any secret in it) is never held past res.json. */
function capture(res: Response, secretFields: readonly string[]): () => string | undefined {
  let kept: string | undefined;
  const json = res.json.bind(res);
  res.json = (b: unknown) => { kept = storableAnswer(b, secretFields); return json(b); };
  return () => kept;
}

async function replay(req: Request, res: Response, keyId: unknown, idemKey: string, fingerprint: string, send: Send): Promise<void> {
  const prior = await ApiIdempotency.findOne({ keyId, idemKey }).lean<{ fingerprint: string; state: string; status?: number; body?: string }>();
  if (!prior) { send(req, res, 409, 'idempotency_in_progress', 'A request with this Idempotency-Key is still running. Try again shortly.'); return; }
  if (prior.fingerprint !== fingerprint) { send(req, res, 422, 'idempotency_key_reused', 'This Idempotency-Key was used with a different request. Use a new key for a new request.'); return; }
  if (prior.state !== 'done') { send(req, res, 409, 'idempotency_in_progress', 'A request with this Idempotency-Key is still running. Try again shortly.'); return; }
  res.setHeader('Idempotent-Replayed', 'true');
  res.status(prior.status ?? 200).type('application/json').send(prior.body ?? '{}');
}

function keyed(opts: { required: boolean; secretFields?: readonly string[] }, ownerOf: (req: Request, res: Response) => Owner | null, send: Send) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const raw = req.headers['idempotency-key'];
    const idemKey = Array.isArray(raw) ? raw[0] : raw;
    if (!idemKey) {
      if (opts.required) { send(req, res, 400, 'idempotency_key_required', 'Send an Idempotency-Key header (any unique string, e.g. a UUID) so a retried request never acts twice.'); return; }
      next();
      return;
    }
    if (!KEY_RE.test(idemKey)) { send(req, res, 400, 'invalid_idempotency_key', 'The Idempotency-Key must be 1 to 255 visible characters.'); return; }
    const owner = ownerOf(req, res);
    if (!owner) { next(); return; }
    const fingerprint = fingerprintOf(req.method, req.baseUrl + req.path, req.body);
    try {
      await ApiIdempotency.create({ keyId: owner.keyId, scope: owner.scope, ...(owner.workspaceId ? { workspaceId: owner.workspaceId } : {}), idemKey, fingerprint, state: 'running', expiresAt: new Date(Date.now() + KEEP_MS) });
    } catch (e) {
      if ((e as { code?: number }).code === 11000) { await replay(req, res, owner.keyId, idemKey, fingerprint, send); return; }
      logger.error('Idempotency record failed', e as Error);
      send(req, res, 500, 'internal_error', 'Something went wrong on our side. Try again.');
      return;
    }
    const body = capture(res, opts.secretFields ?? []);
    res.on('finish', () => {
      const done = res.statusCode < 500
        ? ApiIdempotency.updateOne({ keyId: owner.keyId, idemKey }, { $set: { state: 'done', status: res.statusCode, body: body() ?? '{}' } })
        : ApiIdempotency.deleteOne({ keyId: owner.keyId, idemKey });
      void done.catch((e: Error) => logger.warn('Idempotency answer not saved', { error: e.message }));
    });
    next();
  };
}

/** Public API (/api/v1): keys per API key, the v1 error shape. */
export function idempotency(opts: { required: boolean; secretFields?: readonly string[] }) {
  return keyed(opts, (_req, res) => { const ctx = apiContext(res); return { keyId: ctx.keyId, workspaceId: ctx.workspaceId, scope: 'key' }; }, sendError);
}

/** Internal write routes (after `protect`): keys per signed-in person, the app's error shape; no header, no change. */
export function internalIdempotency() {
  return keyed(
    { required: false },
    (req) => (req.user?.userId && mongoose.Types.ObjectId.isValid(req.user.userId) ? { keyId: new mongoose.Types.ObjectId(req.user.userId), scope: 'user' } : null),
    (_req, res, status, code, message) => { res.status(status).json({ success: false, code, message }); },
  );
}
