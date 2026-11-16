import type { Request, Response, NextFunction } from 'express';

/**
 * Refuses any request whose body, query or params carry a key starting with
 * "$" (a Mongo operator). Handlers put request values into filters, and a
 * value like {"$ne": null} in place of a string would match any document
 * (the password-reset takeover found in the 2026-11-16 review). Nothing Cue
 * sends uses such keys, so refusing them is safe; handlers still check types.
 */

function hasOperatorKey(value: unknown, depth = 0): boolean {
  if (depth > 20 || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((v) => hasOperatorKey(v, depth + 1));
  return Object.keys(value).some((k) => k.startsWith('$') || hasOperatorKey((value as Record<string, unknown>)[k], depth + 1));
}

export function noOperators(req: Request, res: Response, next: NextFunction): void {
  if (hasOperatorKey(req.body) || hasOperatorKey(req.query) || hasOperatorKey(req.params)) {
    res.status(400).json({ success: false, message: 'Invalid request' });
    return;
  }
  next();
}
