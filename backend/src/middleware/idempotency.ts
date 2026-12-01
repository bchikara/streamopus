import { createHash } from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { ApiIdempotency } from '../models/ApiKey';
import { apiContext } from './apiKeyAuth';
import { sendError } from '../services/publicApi/errors';
import { logger } from '../utils/logger';

/**
 * Idempotency-Key on public API POSTs (Stripe's rules): the first request
 * with a key runs and its answer is kept 24 hours; the same key again
 * returns that answer (`Idempotent-Replayed: true`) without acting twice;
 * the same key with a different request is refused (422); while the first
 * is still running a repeat gets 409. Server errors are not kept, so the
 * client may retry them. Keys are per API key, never shared across keys.
 */

const KEEP_MS = 24 * 3600_000;
const KEY_RE = /^[\x21-\x7E]{1,255}$/;

export const fingerprintOf = (method: string, path: string, body: unknown): string =>
  createHash('sha256').update(`${method} ${path}\n${JSON.stringify(body ?? null)}`).digest('hex');

function capture(res: Response): () => string | undefined {
  let sent: string | undefined;
  const json = res.json.bind(res);
  res.json = (b: unknown) => { sent = JSON.stringify(b); return json(b); };
  return () => sent;
}

async function replay(req: Request, res: Response, keyId: unknown, idemKey: string, fingerprint: string): Promise<void> {
  const prior = await ApiIdempotency.findOne({ keyId, idemKey }).lean<{ fingerprint: string; state: string; status?: number; body?: string }>();
  if (!prior) { sendError(req, res, 409, 'idempotency_in_progress', 'A request with this Idempotency-Key is still running. Try again shortly.'); return; }
  if (prior.fingerprint !== fingerprint) { sendError(req, res, 422, 'idempotency_key_reused', 'This Idempotency-Key was used with a different request. Use a new key for a new request.'); return; }
  if (prior.state !== 'done') { sendError(req, res, 409, 'idempotency_in_progress', 'A request with this Idempotency-Key is still running. Try again shortly.'); return; }
  res.setHeader('Idempotent-Replayed', 'true');
  res.status(prior.status ?? 200).type('application/json').send(prior.body ?? '{}');
}

export function idempotency(opts: { required: boolean }) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const raw = req.headers['idempotency-key'];
    const idemKey = Array.isArray(raw) ? raw[0] : raw;
    if (!idemKey) {
      if (opts.required) { sendError(req, res, 400, 'idempotency_key_required', 'Send an Idempotency-Key header (any unique string, e.g. a UUID) so a retried request never acts twice.'); return; }
      next();
      return;
    }
    if (!KEY_RE.test(idemKey)) { sendError(req, res, 400, 'invalid_idempotency_key', 'The Idempotency-Key must be 1 to 255 visible characters.'); return; }
    const ctx = apiContext(res);
    const fingerprint = fingerprintOf(req.method, req.baseUrl + req.path, req.body);
    try {
      await ApiIdempotency.create({ keyId: ctx.keyId, workspaceId: ctx.workspaceId, idemKey, fingerprint, state: 'running', expiresAt: new Date(Date.now() + KEEP_MS) });
    } catch (e) {
      if ((e as { code?: number }).code === 11000) { await replay(req, res, ctx.keyId, idemKey, fingerprint); return; }
      logger.error('Idempotency record failed', e as Error);
      sendError(req, res, 500, 'internal_error', 'Something went wrong on our side. Try again.');
      return;
    }
    const body = capture(res);
    res.on('finish', () => {
      const done = res.statusCode < 500
        ? ApiIdempotency.updateOne({ keyId: ctx.keyId, idemKey }, { $set: { state: 'done', status: res.statusCode, body: body() ?? '{}' } })
        : ApiIdempotency.deleteOne({ keyId: ctx.keyId, idemKey });
      void done.catch((e: Error) => logger.warn('Idempotency answer not saved', { error: e.message }));
    });
    next();
  };
}
