import type { Request, Response } from 'express';

/**
 * The public API's one error shape (API_DESIGN.md "Public API"), modelled on
 * Stripe's: `{ error: { type, code, message, request_id } }` with the HTTP
 * status saying the class. `message` is plain words for a person; `code` is
 * stable for programs. Internal details never appear.
 */

export type ErrorType =
  | 'invalid_request_error' | 'authentication_error' | 'permission_error' | 'not_found_error'
  | 'rate_limit_error' | 'idempotency_error' | 'conflict_error' | 'api_error' | 'unavailable_error';

const TYPE_OF: Record<number, ErrorType> = {
  400: 'invalid_request_error', 401: 'authentication_error', 403: 'permission_error', 404: 'not_found_error',
  409: 'conflict_error', 422: 'idempotency_error', 429: 'rate_limit_error', 503: 'unavailable_error',
};

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly type: ErrorType = TYPE_OF[status] ?? 'api_error') { super(message); }
}

export interface ErrorBody { error: { type: ErrorType; code: string; message: string; request_id: string } }

export function errorBody(req: Request, status: number, code: string, message: string, type?: ErrorType): ErrorBody {
  return { error: { type: type ?? TYPE_OF[status] ?? 'api_error', code, message, request_id: String(req.headers['x-request-id'] ?? '') } };
}

export function sendError(req: Request, res: Response, status: number, code: string, message: string, type?: ErrorType): void {
  res.status(status).json(errorBody(req, status, code, message, type));
}

/** An error from a service (anything with a numeric status and a message) in the public shape; anything else is a 500 without details. */
export function sendCaught(req: Request, res: Response, error: unknown): boolean {
  if (error instanceof ApiError) { sendError(req, res, error.status, error.code, error.message, error.type); return true; }
  const e = error as { status?: unknown; message?: unknown; code?: unknown };
  if (typeof e?.status === 'number' && e.status >= 400 && e.status < 500 && typeof e.message === 'string') {
    const code = typeof e.code === 'string' && e.code ? e.code.replace(/-/g, '_') : TYPE_OF[e.status] === 'not_found_error' ? 'not_found' : 'invalid_request';
    sendError(req, res, e.status, code, e.message);
    return true;
  }
  if (typeof e?.status === 'number' && e.status === 503 && typeof e.message === 'string') { sendError(req, res, 503, 'not_set_up', e.message); return true; }
  return false;
}
